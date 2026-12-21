import type { Metadata } from "next";
import { createClient } from "@supabase/supabase-js";
import { ORG_NAME, SITE_URL } from "@/lib/config";
import { ResultsView } from "./ResultsView";

type Props = {
  params: Promise<{ eventId: string }>;
};

type EventHead = {
  title: string;
  starts_at: string | null;
};

/** Server-side anon read (no cookies) just for share/SEO metadata. */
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

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { eventId } = await params;
  const ev = await getEventHead(eventId);

  if (!ev?.title) {
    return {
      title: `Results & Standings · ${ORG_NAME}`,
      description: `Official BGMI scrim results and points tables by ${ORG_NAME}.`,
    };
  }

  const dateLabel = ev.starts_at
    ? new Date(ev.starts_at).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      })
    : "";

  const title = `${ev.title} — Results & Standings`;
  const description = `Final standings, WWCD and full points table for ${ev.title}${dateLabel ? ` (${dateLabel})` : ""} — official results by ${ORG_NAME}.`;
  const url = `${SITE_URL}/results/${eventId}`;

  return {
    title,
    description,
    alternates: { canonical: `/results/${eventId}` },
    openGraph: {
      title,
      description,
      url,
      siteName: ORG_NAME,
      type: "article",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function ResultsPage({ params }: Props) {
  const { eventId } = await params;
  return <ResultsView eventId={eventId} />;
}
