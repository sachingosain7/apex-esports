import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ORG_NAME, ORG_TAGLINE, SITE_URL } from "@/lib/config";
import { AISupportBot } from "@/components/AISupportBot";
import { GlobalVoiceProvider } from "@/components/GlobalVoiceProvider";
import { NativeAppShell } from "@/components/NativeAppShell";
import { NetworkStatusBanner } from "@/components/NetworkStatusBanner";
import { ScrollToTopButton } from "@/components/ScrollToTopButton";
import MotionLayer from "@/components/MotionLayer";

/**
 * Motion is ON by default and can be disabled without a code change by setting
 * NEXT_PUBLIC_MOTION=off in the environment. Reduced-motion users always get the
 * static experience regardless of this value.
 */
const MOTION_FLAG = process.env.NEXT_PUBLIC_MOTION ?? "on";

export const viewport: Viewport = {
  themeColor: "#0A1128",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${ORG_NAME} — Daily Scrims, Tournaments & Leagues`,
    template: `%s | ${ORG_NAME}`,
  },
  description: ORG_TAGLINE,
  keywords: [
    "BGMI scrims",
    "esports tournaments",
    "gaming leagues",
    "cash prize tournaments",
    "BGMI tournament",
    "mobile esports India",
  ],
  authors: [{ name: ORG_NAME }],
  creator: ORG_NAME,
  manifest: "/manifest.json",
  icons: {
    icon: ["/icon.svg", "/icon-192.png", "/icon-512.png"],
    shortcut: "/icon.svg",
    // iOS "Add to Home Screen" ignores SVG — it needs a 180x180 PNG apple-touch-icon.
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: ORG_NAME,
  },
  formatDetection: { telephone: false },
  openGraph: {
    type: "website",
    siteName: ORG_NAME,
    title: `${ORG_NAME} — Daily Scrims, Tournaments & Leagues`,
    description: ORG_TAGLINE,
  },
  twitter: {
    card: "summary_large_image",
    title: `${ORG_NAME} — Daily Scrims, Tournaments & Leagues`,
    description: ORG_TAGLINE,
  },
  robots: { index: true, follow: true },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className="dark antialiased"
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var ua=navigator.userAgent||"";var sp=new URLSearchParams(location.search);var q=sp.get("native");if(q==="1")sessionStorage.setItem("upr_native_mode","1");else if(q==="0")sessionStorage.removeItem("upr_native_mode");if(/UprisingEsportsApp/i.test(ua)||!!window.UprisingNative||sessionStorage.getItem("upr_native_mode")==="1"){document.documentElement.setAttribute("data-native","true");}var mf=${JSON.stringify(MOTION_FLAG)};var rm=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;document.documentElement.setAttribute("data-motion",(mf!=="off"&&!rm)?"on":"off");if(mf!=="off"&&!rm){window.__uprMotionFailsafe=setTimeout(function(){document.documentElement.setAttribute("data-motion-failsafe","1");},4000);} }catch(e){document.documentElement.setAttribute("data-motion","off");}})();`,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Geist:wght@100..900&family=Geist+Mono:wght@100..900&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen flex flex-col bg-[#0A1128] text-slate-100 w-full max-w-full overflow-x-clip">
        <GlobalVoiceProvider>
          <NativeAppShell>{children}</NativeAppShell>
          <AISupportBot />
          <ScrollToTopButton />
          <NetworkStatusBanner />
          <MotionLayer />
        </GlobalVoiceProvider>
      </body>
    </html>
  );
}
