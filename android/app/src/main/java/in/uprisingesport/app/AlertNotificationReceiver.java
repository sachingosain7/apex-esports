package in.uprisingesport.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Lightweight background poll receiver delivering Android taskbar notifications
 * even when the Uprising Esports APK is minimized or completely closed.
 */
public class AlertNotificationReceiver extends BroadcastReceiver {

    public static final String ACTION_POLL_ALERTS = "in.uprisingesport.app.ACTION_POLL_ALERTS";
    private static final int POLL_REQUEST_CODE = 4401;
    private static final long POLL_INTERVAL_MS = 90_000L; // 90s while awake; Doze batches gently when idle
    private static final long RECENT_SEED_WINDOW_MS = 2L * 3600L * 1000L;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    public static void scheduleNext(Context context, long delayMs) {
        try {
            String token = NotificationHelper.getDeviceToken(context);
            if (token == null || token.trim().isEmpty()) return;

            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;

            Intent intent = new Intent(context, AlertNotificationReceiver.class);
            intent.setAction(ACTION_POLL_ALERTS);
            PendingIntent pi = PendingIntent.getBroadcast(
                context,
                POLL_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            long triggerAt = SystemClock.elapsedRealtime() + Math.max(15_000L, delayMs);
            alarmManager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
        } catch (Exception ignored) {}
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context appCtx = context.getApplicationContext();
        String token = NotificationHelper.getDeviceToken(appCtx);
        if (token == null || token.trim().isEmpty()) {
            return;
        }

        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                pollServerAndNotify(appCtx, token);
            } catch (Exception ignored) {
            } finally {
                scheduleNext(appCtx, POLL_INTERVAL_MS);
                if (pendingResult != null) {
                    try {
                        pendingResult.finish();
                    } catch (Exception ignored) {}
                }
            }
        });
    }

    private void pollServerAndNotify(Context context, String token) throws Exception {
        String encoded = URLEncoder.encode(token, "UTF-8");
        URL url = new URL("https://uprisingesports.vercel.app/api/notifications?deviceToken=" + encoded);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(9000);
        conn.setReadTimeout(9000);
        conn.setUseCaches(false);

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            conn.disconnect();
            return;
        }

        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(
            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
        )) {
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line);
            }
        } finally {
            conn.disconnect();
        }

        JSONObject root = new JSONObject(sb.toString());
        if (!root.optBoolean("success", false)) return;

        // Refresh rolling 30-day HMAC token if server issued a newer one
        String freshToken = root.optString("deviceToken", "");
        if (!freshToken.isEmpty()) {
            NotificationHelper.saveDeviceToken(context, freshToken);
        }

        JSONObject feed = root.optJSONObject("feed");
        if (feed == null) return;
        JSONArray items = feed.optJSONArray("items");
        if (items == null || items.length() == 0) return;

        boolean alreadySeeded = NotificationHelper.isSeeded(context);
        long nowMs = System.currentTimeMillis();

        // Walk oldest -> newest (up to 25 items) so taskbar stacks cleanly
        int start = Math.min(items.length() - 1, 24);
        for (int i = start; i >= 0; i--) {
            JSONObject it = items.optJSONObject(i);
            if (it == null) continue;

            String id = it.optString("id", "");
            boolean read = it.optBoolean("read", false);
            if (id.isEmpty() || read) continue;

            if (!alreadySeeded) {
                long createdMs = parseIsoMs(it.optString("createdAt", ""));
                if (createdMs > 0 && (nowMs - createdMs) > RECENT_SEED_WINDOW_MS) {
                    NotificationHelper.markSeen(context, id);
                    continue;
                }
            }

            if (!NotificationHelper.hasSeen(context, id)) {
                String title = it.optString("title", "Uprising Esports");
                String body = it.optString("body", "");
                String href = it.optString("href", "/my-tournaments");
                NotificationHelper.postNotification(context, id, title, body, href);
            }
        }

        if (!alreadySeeded) {
            NotificationHelper.setSeeded(context, true);
        }
    }

    private long parseIsoMs(String iso) {
        if (iso == null || iso.trim().isEmpty()) return 0L;
        try {
            return Instant.parse(iso.trim()).toEpochMilli();
        } catch (Exception e) {
            return 0L;
        }
    }
}
