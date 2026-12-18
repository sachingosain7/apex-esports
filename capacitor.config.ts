import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "in.uprisingesport.app",
  appName: "Uprising Esports",
  webDir: "public",
  server: {
    url: "https://uprisingesports.vercel.app",
    cleartext: false,
    allowNavigation: [
      "uprisingesports.vercel.app",
      "*.supabase.co",
      "accounts.google.com",
      "*.google.com",
    ],
  },
  android: {
    allowMixedContent: false,
    // Append the app versionCode so the web layer can detect the installed build
    // and force an in-app update when a newer APK is published.
    // KEEP THIS NUMBER IN SYNC with `versionCode` in android/app/build.gradle.
    appendUserAgent: "UprisingEsportsApp/4",
    backgroundColor: "#0A1128",
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
