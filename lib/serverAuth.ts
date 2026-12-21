// ============================================================
// Server-side caller verification for player-facing API routes.
//
// Never trust a userId / email / whatsapp supplied in a request body or query
// string: anyone can send someone else's. Identity is derived ONLY from the
// Supabase access token (Authorization: Bearer <jwt>) verified with Supabase.
// ============================================================

import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";

export interface VerifiedUser {
  userId: string;
  email: string | null;
  /** WhatsApp number stored in the verified user's own profile metadata (10 digits) */
  whatsapp: string | null;
}

export async function getVerifiedUser(req: NextRequest): Promise<VerifiedUser | null> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) return null;

  try {
    const client = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user) return null;

    const meta = (data.user.user_metadata || {}) as Record<string, unknown>;
    const wa = typeof meta.whatsapp === "string" ? meta.whatsapp.replace(/\D/g, "").slice(-10) : "";

    return {
      userId: data.user.id,
      email: data.user.email ? data.user.email.trim().toLowerCase() : null,
      whatsapp: wa.length === 10 ? wa : null,
    };
  } catch {
    return null;
  }
}

/** Max accepted size for user-supplied base64 images (QR / receipt screenshots), in characters. */
export const MAX_IMAGE_DATA_CHARS = 900_000;

export function isAcceptableImageData(value: string | null | undefined): boolean {
  if (!value) return true;
  if (value.length > MAX_IMAGE_DATA_CHARS) return false;
  return /^data:image\/(png|jpe?g|webp);base64,/i.test(value) || /^https:\/\//i.test(value);
}
