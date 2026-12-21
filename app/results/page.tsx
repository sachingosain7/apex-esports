import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@supabase/supabase-js";
import { ORG_NAME, SITE_URL } from "@/lib/config";

// Results change as lobbies finish — refresh the hub without needing a redeploy.
export const revalidate = 300;

export const metadata: Metadata = {
  title: `Results & Standings · ${ORG_NAME}`,
  description: `Browse official BGMI scrim results — final standings, WWCD and full points tables published by ${ORG_NAME}.`,
  alternates: { canonical: "/results" },
  openGraph: {
    title: `Results & Standings · ${ORG_NAME}`,
    description: `Official BGMI scrim results and points tables by ${ORG_NAME}.`,
    url: `${SITE_URL}/results`,
    siteName: ORG_NAME,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: `Results & Standings · ${ORG_NAME}`,
    description: `Official BGMI scrim results and points tables by ${ORG_NAME}.`,
  },
};

type ResultRow = {
  id: string;
  title: string;
  starts_at: string | null;
  prize_pool_paise: number | null;
};

function toIstDate(iso: string | null): string {
  if (!iso) return "Date TBA";
  return new Date(iso).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/** Server-side anon read (no cookies) — public results hub. */
async function getPublishedResults(): Promise<ResultRow[]> {
  try {
    const sb = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      { auth: { persistSession: false, autoRefreshToken: false } }
    );

    const { data: tables } = await sb
      .from("points_tables")
      .select("event_id, data")
      .eq("is_published", true);

    // Only lobbies whose standings actually carry scores — a published-but-empty
    // row would otherwise list a lobby that renders an empty results page.
    const ids = Array.from(
      new Set(
        (tables || [])
          .filter((t) => Array.isArray(t.data) && t.data.length > 0)
          .map((t) => t.event_id)
          .filter(Boolean)
      )
    ) as string[];
    if (ids.length === 0) return [];

    const { data: events } = await sb
      .from("events")
      .select("id, title, starts_at, prize_pool_paise")
      .in("id", ids)
      .order("starts_at", { ascending: false })
      .limit(60);

    return (events as ResultRow[]) || [];
  } catch {
    return [];
  }
}

export default async function ResultsIndexPage() {
  const results = await getPublishedResults();

  return (
    <div className="min-h-screen bg-[#06070B] text-white">
      <div className="mx-auto max-w-3xl px-3 sm:px-6 py-6 sm:py-10 space-y-5">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2 text-sm font-black text-white/90 hover:text-white">
            <span className="text-base">🎮</span>
            <span>{ORG_NAME}</span>
          </Link>
          <Link href="/#tournaments" className="rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-3.5 py-2 text-xs font-black text-slate-950 transition-colors">
            Play a scrim →
          </Link>
        </div>

        {/* Header */}
        <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-[#0A1128] to-[#141f3d] p-5 sm:p-7">
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-400">Official Results</p>
          <h1 className="mt-1 text-xl sm:text-3xl font-black leading-tight">Results &amp; Standings</h1>
          <p className="mt-2 text-xs text-slate-300 max-w-lg">
            Every published points table from {ORG_NAME} — final standings, WWCD and full match-by-match results.
          </p>
        </div>

        {results.length === 0 ? (
          <div className="rounded-3xl border border-white/10 bg-white/5 p-10 text-center space-y-2">
            <p className="text-3xl">📊</p>
            <p className="font-black text-base">No results published yet</p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Standings appear here the moment a lobby&apos;s points table goes official. Head to the homepage to see today&apos;s scrims.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {results.map((ev) => (
              <Link
                key={ev.id}
                href={`/results/${ev.id}`}
                className="block rounded-2xl border border-white/10 bg-white/5 hover:bg-white/10 hover:border-amber-400/40 p-4 transition-colors"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-black text-sm truncate">{ev.title || "Uprising Scrims Lobby"}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                      <span>📅 {toIstDate(ev.starts_at)}</span>
                      {ev.prize_pool_paise && ev.prize_pool_paise > 0 && (
                        <span>💰 ₹{Math.round(ev.prize_pool_paise / 100).toLocaleString("en-IN")}</span>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-black text-amber-300">View →</span>
                </div>
              </Link>
            ))}
          </div>
        )}

        <p className="text-center text-[11px] text-slate-500 pt-2">
          Official results by {ORG_NAME} · built for the underdogs
        </p>
      </div>
    </div>
  );
}
