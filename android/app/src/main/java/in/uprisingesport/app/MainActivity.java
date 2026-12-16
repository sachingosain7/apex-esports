package in.uprisingesport.app;

import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.webkit.JavascriptInterface;
import androidx.activity.EdgeToEdge;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private volatile boolean voiceCallActive = false;
    private volatile String activeVoiceLabel = "Uprising Lobby Voice";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new UprisingNativeBridge(), "UprisingNative");
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (voiceCallActive) {
            triggerPictureInPicture();
        }
    }

    @Override
    public void onDestroy() {
        stopVoiceService();
        super.onDestroy();
    }

    private void syncPipParams() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 10))
                    .setAutoEnterEnabled(voiceCallActive);
                setPictureInPictureParams(builder.build());
            } catch (Exception ignored) {}
        }
    }

    private void triggerPictureInPicture() {
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            return;
        }
        try {
            PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(16, 10));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setAutoEnterEnabled(voiceCallActive);
            }
            enterPictureInPictureMode(builder.build());
        } catch (Exception ignored) {}
    }

    private void startVoiceService(String label) {
        try {
            Intent serviceIntent = new Intent(this, VoiceForegroundService.class);
            serviceIntent.putExtra(VoiceForegroundService.EXTRA_LABEL, label);
            ContextCompat.startForegroundService(this, serviceIntent);
        } catch (Exception ignored) {}
    }

    private void stopVoiceService() {
        try {
            stopService(new Intent(this, VoiceForegroundService.class));
        } catch (Exception ignored) {}
    }

    public class UprisingNativeBridge {
        @JavascriptInterface
        public void setVoiceCallActive(boolean active, String label) {
            voiceCallActive = active;
            if (label != null && !label.trim().isEmpty()) {
                activeVoiceLabel = label;
            }
            runOnUiThread(() -> {
                if (active) {
                    startVoiceService(activeVoiceLabel);
                } else {
                    stopVoiceService();
                }
                syncPipParams();
            });
        }

        @JavascriptInterface
        public void enterPipMode() {
            runOnUiThread(() -> triggerPictureInPicture());
        }
    }
}
