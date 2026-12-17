package in.uprisingesport.app;

import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private volatile boolean voiceCallActive = false;
    private volatile String activeVoiceLabel = "Uprising Lobby Voice";
    private OnBackPressedCallback backCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new UprisingNativeBridge(), "UprisingNative");
        }
        handleIncomingAuthIntent(getIntent());
        registerBackHandler();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingAuthIntent(intent);
    }

    private void handleIncomingAuthIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null) return;

        String scheme = data.getScheme();
        String targetUrl = null;

        if ("uprising".equalsIgnoreCase(scheme)) {
            String query = data.getEncodedQuery();
            String fragment = data.getEncodedFragment();
            StringBuilder sb = new StringBuilder("https://uprisingesports.vercel.app/login");
            if (query != null && !query.isEmpty()) {
                sb.append("?").append(query);
            }
            if (fragment != null && !fragment.isEmpty()) {
                sb.append("#").append(fragment);
            }
            targetUrl = sb.toString();
        } else if ("https".equalsIgnoreCase(scheme) && "uprisingesports.vercel.app".equalsIgnoreCase(data.getHost())) {
            targetUrl = data.toString();
        }

        if (targetUrl != null && getBridge() != null && getBridge().getWebView() != null) {
            final String loadTarget = targetUrl;
            getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(loadTarget));
        }
    }

    /**
     * Routes the Android hardware / 3-button back AND the swipe (predictive) back gesture through
     * the in-app router instead of immediately closing the app.
     *
     * This registers an {@link OnBackPressedCallback} on the OnBackPressedDispatcher rather than
     * overriding the legacy onBackPressed() method: this app targets a recent SDK where predictive
     * back is enabled by default, so the platform delivers back via OnBackInvokedCallback and never
     * calls onBackPressed(). The dispatcher is the single hook that both the legacy and the
     * predictive/gesture paths funnel into.
     *
     * Order of handling:
     *   1. The web app gets first refusal (closes an open menu drawer / shows the
     *      "press back again to exit" hint) via window.__uprisingBackGuard().
     *   2. If the web app still has its own in-app history, walk back through it.
     *   3. Only exit the app when there is nowhere left to go.
     */
    private void registerBackHandler() {
        backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = (getBridge() != null) ? getBridge().getWebView() : null;
                if (webView == null) {
                    performExitBack();
                    return;
                }

                final boolean canGoBack = webView.canGoBack();
                try {
                    webView.evaluateJavascript(
                        "(function(){try{return (window.__uprisingBackGuard?window.__uprisingBackGuard(" + canGoBack + "):\"pass\");}catch(e){return \"pass\";}})();",
                        value -> {
                            String result = value == null ? "pass" : value.replace("\"", "").trim();
                            if ("handled".equalsIgnoreCase(result)) {
                                // The web app consumed the back press.
                                return;
                            }
                            if ("exit".equalsIgnoreCase(result) || !canGoBack) {
                                performExitBack();
                                return;
                            }
                            webView.goBack();
                        }
                    );
                } catch (Exception e) {
                    if (canGoBack) {
                        webView.goBack();
                    } else {
                        performExitBack();
                    }
                }
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);
    }

    private void performExitBack() {
        // Disable our callback so the dispatcher falls through to the system default (exit the app)
        // instead of re-invoking ourselves in a loop.
        if (backCallback != null) {
            backCallback.setEnabled(false);
        }
        getOnBackPressedDispatcher().onBackPressed();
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
