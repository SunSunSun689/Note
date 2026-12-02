#!/usr/bin/env bash
# Build the share receiver with Android SDK build-tools and a local signing identity.
set -euo pipefail
cd "$(dirname "$0")"
sdk_root=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
bt=${BUILD_TOOLS:-$sdk_root/build-tools/34.0.0}
platform=${ANDROID_JAR:-$sdk_root/platforms/android-34/android.jar}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage"/{res/values,generated,classes,dex}
cp -R res/. "$stage/res/"
python3 - "$stage/res/values/server.xml" "${1:-}" <<'PY'
import sys
from urllib.parse import urlsplit
from xml.etree.ElementTree import Element, SubElement, ElementTree
value = sys.argv[2].rstrip('/')
if value:
    url = urlsplit(value)
    if url.scheme not in ('http', 'https') or not url.hostname or url.username or url.password or url.path or url.query or url.fragment:
        raise SystemExit('Expected an HTTP(S) origin')
root = Element('resources')
SubElement(root, 'string', name='default_server').text = value
ElementTree(root).write(sys.argv[1], encoding='utf-8')
PY
"$bt/aapt2" compile --dir "$stage/res" -o "$stage/res.zip"
"$bt/aapt2" link -I "$platform" --manifest AndroidManifest.xml --java "$stage/generated" -o "$stage/app.apk" "$stage/res.zip"
javac --release 8 -encoding UTF-8 -cp "$platform" -d "$stage/classes" "$stage/generated/org/nextai/focus/R.java" src/org/nextai/focus/ShareActivity.java
jar cf "$stage/classes.jar" -C "$stage/classes" .
"$bt/d8" --lib "$platform" --min-api 23 --output "$stage/dex" "$stage/classes.jar"
(cd "$stage/dex" && zip -q "$stage/app.apk" classes.dex)
"$bt/zipalign" -f 4 "$stage/app.apk" "$stage/aligned.apk"

keys=${XDG_DATA_HOME:-$HOME/.local/share}/lecture-translator/android-signing
mkdir -p -m 700 "$keys"
if [[ ! -e "$keys/share.p12" ]]; then
    if [[ ! -e "$keys/password" ]]; then (umask 077 && openssl rand -hex 32 > "$keys/password"); fi
    (umask 077 && keytool -genkeypair -alias focus -keyalg RSA -keysize 3072 -validity 10000 \
        -keystore "$keys/share.p12" -storepass:file "$keys/password" -dname "CN=Lecture Focus Share")
fi
output=../client/public/downloads
mkdir -p "$output"
"$bt/apksigner" sign --ks "$keys/share.p12" --ks-pass "file:$keys/password" --out "$stage/focus-share.apk" "$stage/aligned.apk"
"$bt/apksigner" verify "$stage/focus-share.apk"
install -m 644 "$stage/focus-share.apk" "$output/focus-share.apk"
