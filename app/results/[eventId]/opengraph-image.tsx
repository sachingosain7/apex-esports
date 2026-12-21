import { ImageResponse } from "next/og";
import { createClient } from "@supabase/supabase-js";
import { ORG_NAME, SITE_DOMAIN } from "@/lib/config";

export const alt = `Official BGMI scrim results and standings by ${ORG_NAME}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

type EventHead = {
  title: string | null;
  starts_at: string | null;
};

/** Server-side anon read (no cookies) — same source as the results page itself. */
async function getEventHead(eventId: string): Promise<EventHead | null> {
  try {
    const sb = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const { data } = await sb
      .from("events")
      .select("title, starts_at")
      .eq("id", eventId)
      .maybeSingle();
    return (data as EventHead) || null;
  } catch {
    return null;
  }
}

function toIstDate(iso: string | null): string {
  if (!iso) return "Date to be announced";
  return new Date(iso).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

export default async function Image({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const ev = await getEventHead(eventId);

  const title = ev?.title?.trim() || "Uprising Scrims Lobby";
  const dateLabel = toIstDate(ev?.starts_at ?? null);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "70px 72px",
          background: "linear-gradient(135deg, #06070B 0%, #0A1128 55%, #141f3d 100%)",
          fontFamily: "sans-serif",
        }}
      >
        {/* Top bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div style={{ display: "flex", width: 18, height: 18, background: "#FFB800", borderRadius: 5, marginRight: 14 }} />
            <div
              style={{
                display: "flex",
                color: "#FFFFFF",
                fontSize: 26,
                fontWeight: 900,
                letterSpacing: 4,
              }}
            >
              {ORG_NAME.toUpperCase()}
            </div>
          </div>
          <div
            style={{
              display: "flex",
              color: "#FFB800",
              fontSize: 20,
              fontWeight: 900,
              letterSpacing: 5,
              border: "2px solid rgba(255,184,0,0.45)",
              borderRadius: 999,
              padding: "8px 22px",
            }}
          >
            OFFICIAL RESULTS
          </div>
        </div>

        {/* Title block */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              color: "#FFFFFF",
              fontSize: 66,
              fontWeight: 900,
              lineHeight: 1.12,
              maxWidth: 1000,
            }}
          >
            {title.length > 58 ? `${title.slice(0, 57)}…` : title}
          </div>
          <div style={{ display: "flex", color: "#94a3b8", fontSize: 30, fontWeight: 600, marginTop: 20 }}>
            {dateLabel}
          </div>
        </div>

        {/* Bottom bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex" }}>
            {["Final Standings", "Points Table", "WWCD", "Match-by-Match"].map((chip) => (
              <div
                key={chip}
                style={{
                  display: "flex",
                  color: "#e2e8f0",
                  fontSize: 22,
                  fontWeight: 700,
                  background: "rgba(255,255,255,0.08)",
                  border: "1px solid rgba(255,255,255,0.14)",
                  borderRadius: 12,
                  padding: "10px 20px",
                  marginRight: 14,
                }}
              >
                {chip}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", color: "#FFB800", fontSize: 24, fontWeight: 900 }}>
            {SITE_DOMAIN}
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
