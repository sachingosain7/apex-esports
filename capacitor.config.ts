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
    appendUserAgent: "UprisingEsportsApp",
    backgroundColor: "#0A1128",
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
