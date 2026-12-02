# 随译看

随译看是一套面向家庭局域网的 YouTube 简体中文字幕服务。台式机负责下载、转写和翻译；手机、平板或桌面浏览器负责播放。Android 分享菜单里的入口名为「专注观看」。同一视频再次分享会打开已有任务。

```mermaid
flowchart LR
    A[分享或粘贴 YouTube 链接] --> B{已有任务?}
    B -->|有| P[打开专注页]
    B -->|无| C[估算空间并下载原片]
    C --> D{有英文字幕?}
    D -->|有| E[解析时间轴]
    D -->|无| F[本地 Whisper 转写]
    E --> G[翻译并逐块保存]
    F --> G
    G --> H[生成三条字幕轨]
    H --> P
    P --> I[Android 按需生成画面内嵌中文字幕版]
```

## 安装与启动

在 Linux 台式机准备 Node.js 22、pnpm 9、FFmpeg（含 ffprobe、libass、libx264 和 AAC 编码器）、Noto Sans CJK SC 中文字体，以及 Python 3 和 venv。数据盘应有超过 15 GiB 的可用空间供任务使用。在仓库根目录执行以下命令。若系统限制 pip 安装到用户目录，可用 pipx 安装 yt-dlp，并将它加入 PATH。

```bash
cd apps/lecture-translator
python3 -m pip install --user -U yt-dlp
yt-dlp --version
pnpm install --frozen-lockfile
bash whisper/setup.sh
pnpm build
pnpm start
```

使用 PyPI 镜像时可运行 `PIP_INDEX=https://pypi.tuna.tsinghua.edu.cn/simple bash whisper/setup.sh`。Whisper 首次转写时会下载模型，默认使用 small。需要模型镜像时，在启动服务前设置 `export HF_ENDPOINT=https://hf-mirror.com`。

1. 在台式机打开 `http://localhost:8931/settings`，填写 API 地址、模型、API Key 后保存。默认使用 DeepSeek，其他服务需兼容 OpenAI chat completions 和 JSON 对象响应。
2. 在首页粘贴 YouTube 视频链接。访问 YouTube 使用台式机网络，可在设置页填写台式机可用的 HTTP 或 SOCKS5 代理。默认下载画质为 720p。
3. 用 `hostname -I` 查看台式机的 Wi-Fi 地址，在手机浏览器打开 `http://<台式机地址>:8931`。打开已完成任务，画面内默认显示中文字幕，播放器下方可切换双语、英文或关闭字幕，Android 打开后默认铺满页面，点中央播放键进入系统全屏。内嵌中文版把译文直接压进画面，竖屏每行最多 12 字、每屏最多两行。长视频第一次制作需要等待；切换英文、双语或关字幕会使用原片。
4. 家庭网络中留空访问令牌时，能连接服务的设备都可以修改配置、提交和删除任务。设置令牌后，每台设备首次打开时输入一次。当前访问令牌由整台服务共用，持有者可以管理任务和设置。HTTP 明文传输，请仅在可信网络使用。模型密钥保存在服务端 config.json 中，文件权限为 600；备份配置时请按凭据保存。

## 数据与运行参数

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| HOST / PORT | 0.0.0.0 / 8931 | 监听地址和端口 |
| DATA_DIR | 子项目下的 data | 配置、任务和下载文件 |
| CONFIG_PATH | DATA_DIR/config.json | 配置文件位置 |
| YTDLP_PATH | PATH 中的 yt-dlp | 指定可执行文件 |
| ACCESS_TOKEN | 配置文件中的访问令牌 | 启动时覆盖令牌 |

每个任务位于 `DATA_DIR/jobs/<任务 ID>/`。备份或发到其他设备时，可按用途选择文件。

| 文件 | 用途 |
| --- | --- |
| `video.mp4` | 保留原声的原视频 |
| `mobile-zh.mp4` | Android 播放用成品，离线观看可直接复制；再次生成可复用译文 |
| `zh.vtt`、`en.vtt`、`bilingual.vtt` | 播放器可单独加载的简体中文、英文、双语字幕 |
| `segments.json`、`translated.json`、`meta.json` | 字幕时间轴、翻译检查点和任务记录 |

服务启动时会恢复排队或运行中的任务。翻译按块保存，已落盘的完整块可复用，尚未保存的请求可能重发。失败任务可在首页重试。保留天数默认为 7，启动时按创建时间清理过期的已完成任务，设为 0 可永久保留。删除任务会同时删除视频和字幕。

## 存储预算、回收与重试

| 保护项 | 当前行为 |
| --- | --- |
| 任务预算 | 同一服务的任务文件合计 6 GiB，包含原片、内嵌版和处理中间文件。模型、依赖和安装包在任务目录以外。 |
| 磁盘保底 | 为 DATA_DIR 所在文件系统留 15 GiB，并为写入留出 64 MiB 缓冲。服务会在下载前估算峰值，在翻译前按原片实际大小复核。 |
| 运行中检查 | 下载、合并和内嵌版压制共用一条队列；活动任务每秒检查磁盘。其他程序也能写盘，实际可用空间可能短时低于阈值。 |
| 压力回收 | 先清理可重建的临时文件，再按最近访问时间回收已完成任务的手机字幕版缓存。保留原片和译文，跳过正在播放或受保护的缓存。 |
| 恢复 | 下载或翻译因空间不足而失败时，界面显示预计缺口。释放空间后重试已有任务，已保存的完整翻译块会复用；只有内嵌版失败时可单独重试压制。 |

「任务保留天数」与空间回收独立。默认 7 天的设置可能在服务下次启动时删除整项过期任务；想长期保存某条成品，可另行复制到任务目录外。

## systemd 用户服务

先完成构建并停止前台实例。在子项目目录运行以下命令。示例单元假设仓库位于当前用户的 Desktop/openai-translator，其他位置请修改安装后的 WorkingDirectory。

```bash
mkdir -p ~/.config/systemd/user ~/.config/lecture-translator
cp deploy/lecture-translator.service ~/.config/systemd/user/
(umask 077; touch ~/.config/lecture-translator/environment)
# 首次配置 PATH，保留环境文件中已有的其他设置
grep -q '^PATH=' ~/.config/lecture-translator/environment || printf 'PATH=%s\n' "$PATH" >> ~/.config/lecture-translator/environment
systemctl --user daemon-reload
systemctl --user enable --now lecture-translator
journalctl --user -u lecture-translator -f
```

环境文件每行一个 `名称=值`。使用 nvm 或用户级 yt-dlp 时，PATH 需包含相应的 bin 目录。需要代理或 HF_ENDPOINT 时也在这里设置，修改后执行 `systemctl --user restart lecture-translator`。

## 故障排查

- **手机打不开**。确认同一 Wi-Fi、地址正确、HOST 可接受局域网连接。在启用 UFW 的主机上，可按实际家庭网段放行，例如 `sudo ufw allow from 192.168.1.0/24 to any port 8931 proto tcp`。
- **获取课程信息超时或 403**。在服务所在台式机检查代理、升级 yt-dlp，并用同一链接运行 `yt-dlp --simulate '视频链接'`。若视频需要登录，可在 config.json 中将 cookiesFile 设为服务用户可读的 Netscape 格式 cookies 文件的绝对路径，然后重启。
- **模型下载失败**。检查 HF_ENDPOINT 和运行服务的代理环境。若报 Unknown scheme for proxy URL，检查 ALL_PROXY 和 all_proxy 中的协议；已有 HTTP(S) 代理时可移除无效的全局代理设置。
- **磁盘空间不足**。打开设置页的「任务存储」，查看缺口和按原片大小排列的任务。腾出空间后点重试。
- **翻译鉴权失败**。在设置页核对供应商地址、模型权限与密钥，保存后重试该任务。课程服务访问令牌和翻译服务 API Key 分别用于登录课程站和调用模型。

在子项目目录运行 `pnpm test` 和 `pnpm build` 可检查单测以及前后端类型和构建。

播放器浏览器回归可运行 `pnpm exec playwright install chromium` 和 `pnpm test:e2e`。该用例使用临时任务目录、生成的视频和模拟翻译接口，运行时需要 ffmpeg 和 yt-dlp。

## 从安卓 YouTube 分享到专注观看

先按下一节构建 APK，再运行 `pnpm build`，设置页才会出现下载入口。手机、平板与台式机连同一 Wi-Fi，在课程站的设置页下载并安装「专注观看」。每台设备安装一次。YouTube 中点「分享」，在系统分享面板（有时需先点「更多」）选择「专注观看」。浏览器会打开这条视频，并自动创建或复用翻译任务。分享链接带时间时从该处播放。翻译期间可以切回 YouTube，服务会继续工作。字幕就绪时，专注页会提示并加载画内字幕。「回 YouTube」链接带当前播放时间，由安卓决定交给 YouTube 应用还是浏览器。翻译提示显示在专注页内。

服务地址改变时，从桌面打开「专注观看」修改地址。分享入口把链接交给浏览器，访问令牌由原有网页登录流程处理。APK 内只预填服务地址。

### 构建 Android 安装包

在本子项目目录运行，使用 JDK 11 或更高、Android SDK Platform 34 和 Build Tools 34.0.0，以及 Python 3、zip 和 OpenSSL。

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
bash android/build.sh
pnpm build
```

上述方式在首次使用时填写服务地址。也可将 `http://<台式机地址>:8931` 作为脚本第一个参数，预填本部署的地址。脚本将签名 APK 放进 client/public/downloads，网页构建时打包到下载目录。首次构建生成本地签名，更新安装包时需使用同一签名，请备份用户数据目录下的 lecture-translator/android-signing。
