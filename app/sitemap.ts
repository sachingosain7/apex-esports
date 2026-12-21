import type { MetadataRoute } from "next";
import { createClient } from "@supabase/supabase-js";
import { SITE_URL } from "@/lib/config";

// Keep newly published results in the sitemap without a redeploy.
export const revalidate = 3600;

/**
 * Event ids that already have a published points table.
 * Best-effort: a failed/absent read simply omits those URLs.
 */
async function getPublishedResultIds(): Promise<string[]> {
  try {
    const sb = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const { data } = await sb
      .from("points_tables")
      .select("event_id, data")
      .eq("is_published", true)
      .limit(500);
    // Only list results pages that actually render standings.
    return Array.from(
      new Set(
        (data || [])
          .filter((t) => Array.isArray(t.data) && t.data.length > 0)
          .map((t) => t.event_id)
          .filter(Boolean)
      )
    ) as string[];
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const routes: Array<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "", changeFrequency: "hourly", priority: 1.0 },
    { path: "/my-tournaments", changeFrequency: "always", priority: 0.9 },
    { path: "/results", changeFrequency: "daily", priority: 0.9 },
    { path: "/leaderboard", changeFrequency: "daily", priority: 0.85 },
    { path: "/register", changeFrequency: "always", priority: 0.85 },
    { path: "/how-it-works", changeFrequency: "weekly", priority: 0.85 },
    { path: "/download-app", changeFrequency: "weekly", priority: 0.85 },
    { path: "/faq", changeFrequency: "weekly", priority: 0.8 },
    { path: "/about-us", changeFrequency: "monthly", priority: 0.75 },
    { path: "/fair-play", changeFrequency: "monthly", priority: 0.75 },
    { path: "/contact-us", changeFrequency: "monthly", priority: 0.75 },
    { path: "/terms-and-conditions", changeFrequency: "monthly", priority: 0.6 },
    { path: "/privacy-policy", changeFrequency: "monthly", priority: 0.6 },
    { path: "/refund-policy", changeFrequency: "monthly", priority: 0.65 },
  ];

  const staticEntries: MetadataRoute.Sitemap = routes.map((r) => ({
    url: `${SITE_URL}${r.path}`,
    lastModified: now,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));

  // Published lobby results — individually indexable.
  const resultIds = await getPublishedResultIds();
  const resultEntries: MetadataRoute.Sitemap = resultIds.map((id) => ({
    url: `${SITE_URL}/results/${id}`,
    lastModified: now,
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  return [...staticEntries, ...resultEntries];
}
