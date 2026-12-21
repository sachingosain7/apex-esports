"use client";

import { supabase } from "@/lib/supabase";

/**
 * fetch() wrapper that attaches the signed-in user's Supabase access token so
 * the server can verify who is calling (wallet, payments, tickets, ...).
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let token = "";
  try {
    const { data } = await supabase.auth.getSession();
    token = data.session?.access_token || "";
  } catch {
    // continue without a token; the server will respond 401 where auth is required
  }

  const headers = new Headers(init.headers || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
