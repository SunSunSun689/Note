package org.nextai.focus;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.widget.EditText;
import android.widget.Toast;

public class ShareActivity extends Activity {
    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        String server = getPreferences(MODE_PRIVATE).getString("server", getString(R.string.default_server));
        String shared = null;
        if (Intent.ACTION_SEND.equals(getIntent().getAction())) {
            CharSequence text = getIntent().getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text == null || text.length() == 0 || text.length() > 8192) {
                Toast.makeText(this, "请从 YouTube 分享视频链接", Toast.LENGTH_LONG).show();
                finish();
                return;
            }
            shared = text.toString();
            if (!server.isEmpty()) {
                open(server, shared);
                return;
            }
        }
        configure(server, shared);
    }

    private void configure(String server, String shared) {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("http://台式机地址:8931");
        input.setText(server);
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("课程同传服务地址")
            .setView(input)
            .setNegativeButton("取消", (d, w) -> finish())
            .setPositiveButton("保存并打开", null)
            .setOnCancelListener(d -> finish())
            .create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            Uri uri = Uri.parse(input.getText().toString().trim());
            if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())) ||
                    uri.getHost() == null || uri.getUserInfo() != null) {
                input.setError("请输入完整的 HTTP 或 HTTPS 地址");
                return;
            }
            String origin = uri.getScheme() + "://" + uri.getEncodedAuthority();
            getPreferences(MODE_PRIVATE).edit().putString("server", origin).apply();
            open(origin, shared);
        });
    }

    private void open(String server, String shared) {
        Uri.Builder uri = Uri.parse(server).buildUpon();
        if (shared != null) uri.path("/share").appendQueryParameter("text", shared);
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri.build()));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "请先安装浏览器", Toast.LENGTH_LONG).show();
        }
        finish();
    }
}
