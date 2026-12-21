import { NextRequest, NextResponse } from "next/server";
import { generateSocialReply } from "@/lib/socialAgent";

const GRAPH_VERSION = "v21.0";

async function postIgCommentReply(commentId: string, message: string, accessToken: string) {
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(commentId)}/replies`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, access_token: accessToken }),
    }
  );
  return res.ok;
}

async function sendIgDmFromComment(commentId: string, text: string, accessToken: string) {
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/me/messages?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { comment_id: commentId },
        message: { text },
      }),
    }
  );
  return res.ok;
}

async function sendIgDmToUser(igScopedUserId: string, text: string, accessToken: string) {
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/me/messages?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { id: igScopedUserId },
        message: { text },
      }),
    }
  );
  return res.ok;
}

/**
 * Meta Instagram Graph API Webhook Verification.
 * Set META_VERIFY_TOKEN in Vercel env vars and paste this URL in Meta App Dashboard.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const mode = sp.get("hub.mode");
  const token = sp.get("hub.verify_token");
  const challenge = sp.get("hub.challenge");
  const expectedToken = (process.env.META_VERIFY_TOKEN || "").trim();

  if (mode === "subscribe" && expectedToken && token === expectedToken && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ ok: false, message: "Webhook verification failed" }, { status: 403 });
}

/**
 * Handles Instagram Comments & Direct Messages via Meta Graph API:
 * - Comment: replies via AI AND attempts Private DM; if DM fails due to privacy/no DM request,
 *   replies publicly asking the user to send a DM Request first before we DM them back.
 * - DM / Message Request accepted: replies directly via AI with Dec 24 scrims & cross-links.
 */
export async function POST(req: NextRequest) {
  try {
    const accessToken = (process.env.META_PAGE_ACCESS_TOKEN || "").trim();
    const igAccountId = (process.env.IG_BUSINESS_ACCOUNT_ID || "").trim();
    const body = (await req.json()) as {
      object?: string;
      entry?: Array<{
        id?: string;
        changes?: Array<{
          field?: string;
          value?: {
            id?: string;
            text?: string;
            from?: { id?: string; username?: string };
            media?: { id?: string };
          };
        }>;
        messaging?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          message?: { mid?: string; text?: string; is_echo?: boolean };
        }>;
      }>;
    };

    if (!accessToken) {
      return NextResponse.json({ ok: true, skipped: "META_PAGE_ACCESS_TOKEN not configured" });
    }

    for (const entry of body.entry || []) {
      // 1. Handle Instagram Comments
      for (const change of entry.changes || []) {
        if (change.field !== "comments") continue;
        const val = change.value;
        const commentId = val?.id;
        const commentText = (val?.text || "").trim();
        const commenterUsername = val?.from?.username || "gamer";
        const commenterId = val?.from?.id || "";

        // Never reply to our own account's comments
        if (!commentId || !commentText || (igAccountId && commenterId === igAccountId)) continue;

        const [dmText, publicReply] = await Promise.all([
          generateSocialReply({
            surface: "instagram_dm",
            incomingText: commentText,
            authorName: commenterUsername,
          }),
          generateSocialReply({
            surface: "instagram_comment",
            incomingText: commentText,
            authorName: commenterUsername,
          }),
        ]);

        // Attempt Private Reply DM first; if blocked by user's privacy / no DM request, ask them to DM Request first
        const dmSent = await sendIgDmFromComment(commentId, dmText, accessToken);
        if (dmSent) {
          await postIgCommentReply(commentId, publicReply, accessToken);
        } else {
          const nudge = await generateSocialReply({
            surface: "instagram_dm_request_nudge",
            incomingText: commentText,
            authorName: commenterUsername,
          });
          await postIgCommentReply(commentId, nudge, accessToken);
        }
      }

      // 2. Handle Instagram Direct Messages (only replies when they message / send DM request)
      for (const msgEvent of entry.messaging || []) {
        if (msgEvent.message?.is_echo) continue;
        const senderId = msgEvent.sender?.id;
        const text = (msgEvent.message?.text || "").trim();
        if (!senderId || !text || (igAccountId && senderId === igAccountId)) continue;

        const dmReply = await generateSocialReply({
          surface: "instagram_dm",
          incomingText: text,
        });
        await sendIgDmToUser(senderId, dmReply, accessToken);
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Instagram webhook error:", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
