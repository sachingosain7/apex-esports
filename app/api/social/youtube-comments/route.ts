import { NextRequest, NextResponse } from "next/server";
import { getServiceRoleSupabase } from "@/lib/cashfreeServer";
import { getVerifiedUser } from "@/lib/serverAuth";
import { generateSocialReply } from "@/lib/socialAgent";

async function getYouTubeAccessToken(): Promise<string | null> {
  const clientId = (process.env.YOUTUBE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.YOUTUBE_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.YOUTUBE_REFRESH_TOKEN || "").trim();
  if (!clientId || !clientSecret || !refreshToken) return null;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { access_token?: string };
  return json.access_token || null;
}

/**
 * Fetches unanswered comments across the YouTube channel's videos/shorts and posts
 * AI-generated replies linking uprisingesports.vercel.app & Instagram.
 * Accepts either Admin Bearer token or Authorization: Bearer <CRON_SECRET>.
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const cronSecret = (process.env.CRON_SECRET || "").trim();
    const isCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    if (!isCron) {
      const caller = await getVerifiedUser(req);
      const svc = getServiceRoleSupabase();
      if (!caller || !svc) {
        return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
      }
      const { data: roles } = await svc
        .from("admin_roles")
        .select("role")
        .eq("user_id", caller.userId)
        .limit(1);
      if (!roles || roles.length === 0) {
        return NextResponse.json({ success: false, message: "Admin access required" }, { status: 403 });
      }
    }

    const channelId = (process.env.YOUTUBE_CHANNEL_ID || "").trim();
    const ytToken = await getYouTubeAccessToken();
    if (!ytToken || !channelId) {
      return NextResponse.json(
        {
          success: false,
          configured: false,
          message:
            "YouTube OAuth env vars (YOUTUBE_CHANNEL_ID, YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN) are not set yet in Vercel.",
        },
        { status: 400 }
      );
    }

    const listUrl = new URL("https://www.googleapis.com/youtube/v3/commentThreads");
    listUrl.searchParams.set("part", "snippet,replies");
    listUrl.searchParams.set("allThreadsRelatedToChannelId", channelId);
    listUrl.searchParams.set("maxResults", "20");
    listUrl.searchParams.set("order", "time");

    const threadsRes = await fetch(listUrl.toString(), {
      headers: { Authorization: `Bearer ${ytToken}` },
    });
    if (!threadsRes.ok) {
      const errTxt = await threadsRes.text();
      return NextResponse.json(
        { success: false, message: `YouTube API error: ${errTxt.slice(0, 200)}` },
        { status: 502 }
      );
    }

    const threadsJson = (await threadsRes.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          topLevelComment?: {
            id: string;
            snippet?: {
              textOriginal?: string;
              authorDisplayName?: string;
              authorChannelId?: { value?: string };
            };
          };
          totalReplyCount?: number;
        };
      }>;
    };

    const clientApiKey = req.headers.get("x-gemini-api-key");
    let repliedCount = 0;

    for (const thread of threadsJson.items || []) {
      const top = thread.snippet?.topLevelComment;
      const topId = top?.id;
      const text = (top?.snippet?.textOriginal || "").trim();
      const authorChannel = top?.snippet?.authorChannelId?.value;
      const replyCount = thread.snippet?.totalReplyCount || 0;

      // Skip comments already replied to or written by our own channel
      if (!topId || !text || replyCount > 0 || authorChannel === channelId) continue;

      const replyText = await generateSocialReply({
        surface: "youtube_comment",
        incomingText: text,
        authorName: top?.snippet?.authorDisplayName || "Player",
        clientApiKey,
      });

      const insertRes = await fetch(
        "https://www.googleapis.com/youtube/v3/comments?part=snippet",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ytToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            snippet: {
              parentId: topId,
              textOriginal: replyText,
            },
          }),
        }
      );
      if (insertRes.ok) repliedCount += 1;
    }

    return NextResponse.json({
      success: true,
      repliedCount,
      message:
        repliedCount > 0
          ? `Posted ${repliedCount} AI replies on YouTube comments!`
          : "All recent YouTube comments already have replies.",
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: err instanceof Error ? err.message : "YouTube sync failed" },
      { status: 500 }
    );
  }
}
