package in.uprisingesport.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Shared notification builder & deduplication store so both live WebView events
 * and the closed-app background Alarm/Broadcast worker deliver real Android taskbar alerts.
 */
public final class NotificationHelper {

    public static final String ALERTS_CHANNEL_ID = "uprising_alerts_channel";
    public static final String EXTRA_TARGET_PATH = "uprising_target_path";
    private static final String PREFS_NAME = "uprising_notif_prefs";
    private static final String KEY_DEVICE_TOKEN = "device_token";
    private static final String KEY_SEEN_IDS = "seen_notif_ids";
    private static final String KEY_SEEDED = "initial_seeded";
    private static final int MAX_SEEN_IDS = 200;

    private NotificationHelper() {}

    public static void createAlertsChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager == null) return;
            NotificationChannel channel = new NotificationChannel(
                ALERTS_CHANNEL_ID,
                "Match IDPs, Points Tables & Payouts",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Status-bar notifications for Room IDs, match results, slot approvals, and payouts");
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
    }

    public static void saveDeviceToken(Context context, String token) {
        if (token == null || token.trim().isEmpty()) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_DEVICE_TOKEN, token.trim()).apply();
    }

    public static String getDeviceToken(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getString(KEY_DEVICE_TOKEN, "");
    }

    public static boolean isSeeded(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_SEEDED, false);
    }

    public static void setSeeded(Context context, boolean seeded) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_SEEDED, seeded).apply();
    }

    public static synchronized boolean hasSeen(Context context, String id) {
        if (id == null || id.trim().isEmpty()) return false;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_SEEN_IDS, "");
        if (raw.isEmpty()) return false;
        for (String item : raw.split(",")) {
            if (item.equals(id.trim())) return true;
        }
        return false;
    }

    public static synchronized void markSeen(Context context, String id) {
        if (id == null || id.trim().isEmpty()) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_SEEN_IDS, "");
        Set<String> set = new LinkedHashSet<>();
        if (!raw.isEmpty()) {
            set.addAll(Arrays.asList(raw.split(",")));
        }
        set.add(id.trim());
        List<String> list = new ArrayList<>(set);
        if (list.size() > MAX_SEEN_IDS) {
            list = list.subList(list.size() - MAX_SEEN_IDS, list.size());
        }
        prefs.edit().putString(KEY_SEEN_IDS, String.join(",", list)).apply();
    }

    public static void postNotification(
        Context context,
        String notifId,
        String title,
        String body,
        String deepLinkPath
    ) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                return;
            }
            if (notifId != null && hasSeen(context, notifId)) {
                return;
            }
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager == null) return;
            createAlertsChannel(context);

            Intent openIntent = new Intent(context, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if (deepLinkPath != null && !deepLinkPath.trim().isEmpty()) {
                openIntent.putExtra(EXTRA_TARGET_PATH, deepLinkPath.trim());
            }

            int reqCode = notifId != null
                ? Math.abs(notifId.hashCode())
                : (int) (System.currentTimeMillis() & 0xffff);
            PendingIntent pendingIntent = PendingIntent.getActivity(
                context,
                reqCode,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            String safeTitle = (title != null && !title.trim().isEmpty()) ? title : "Uprising Esports";
            String safeBody = body != null ? body : "";

            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, ALERTS_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent);

            manager.notify(reqCode, builder.build());
            if (notifId != null) {
                markSeen(context, notifId);
            }
        } catch (Exception ignored) {}
    }
}
