"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { ORG_NAME } from "@/lib/config";
import { LobbyCommsHub, DiscordServerItem } from "@/components/LobbyCommsHub";
import { VerifiedSquadSummary } from "@/lib/lobbyComms";
import { isCompletedLobbyRemovedAfter3Am } from "@/lib/lobbyLifecycle";
import { PlayerNotificationBell } from "@/components/PlayerNotificationBell";
import { useDeviceProfile } from "@/lib/deviceCompat";

interface PlayerLobbyEntry {
  eventId: string;
  eventTitle: string;
  startsAt: string;
  registrationId: string;
  teamName: string;
  slotNumber: number | null;
}

interface AdminLobbyEntry {
  id: string;
  title: string;
  starts_at: string;
  status: string;
  slot_range_start?: number | null;
  custom_slot_assignments?: Record<string, number> | null;
}

function CommsHubContent() {
  const searchParams = useSearchParams();
  const device = useDeviceProfile();
  const requestedEventId = searchParams.get("event") || "";
  const requestedTabRaw = searchParams.get("tab") || "";
  const defaultTab: "general" | "private" | "voice" =
    requestedTabRaw === "voice" || requestedTabRaw === "private" || requestedTabRaw === "general"
      ? requestedTabRaw
      : "general";

  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Admin state
  const [adminLobbies, setAdminLobbies] = useState<AdminLobbyEntry[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>(requestedEventId);
  const [verifiedSquads, setVerifiedSquads] = useState<VerifiedSquadSummary[]>([]);

  // Player state (strictly verified slot holders only)
  const [playerLobbies, setPlayerLobbies] = useState<PlayerLobbyEntry[]>([]);

  const loadRoleAndLobbies = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setErr(null);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const user = authData.user;

      let adminUser = false;
      if (user) {
        const { data: roleRows } = await supabase
          .from("admin_roles")
          .select("role")
          .eq("user_id", user.id);
        if (roleRows && roleRows.length > 0) {
          adminUser = true;
        }
      }
      setIsAdmin(adminUser);

      if (adminUser) {
        const { data: evRows } = await supabase
          .from("events")
          .select("id, kind, title, starts_at, status, slot_range_start, custom_slot_assignments, archived_at")
          .neq("status", "cancelled")
          .order("starts_at", { ascending: false })
          .limit(35);

        const active = ((evRows || []) as AdminLobbyEntry[]).filter(
          (e) => !isCompletedLobbyRemovedAfter3Am(e)
        );
        active.sort((a, b) => {
          const rank = (s: string) => (s === "live" ? 0 : s === "open" ? 1 : 2);
          const diff = rank(a.status) - rank(b.status);
          if (diff !== 0) return diff;
          return new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime();
        });

        setAdminLobbies(active);
        setSelectedEventId((prev) => {
          if (requestedEventId && active.some((e) => e.id === requestedEventId)) return requestedEventId;
          if (prev && active.some((e) => e.id === prev)) return prev;
          return active[0]?.id || "";
        });
        setLoading(false);
        return;
      }

      // Player verification check: collect UTRs and WhatsApp numbers from auth + browser storage
      const utrs = new Set<string>();
      const phones = new Set<string>();

      if (user?.user_metadata?.whatsapp) {
        phones.add(String(user.user_metadata.whatsapp).replace(/\D/g, "").slice(-10));
      }
      try {
        const lastQ = localStorage.getItem("apex_last_lookup_query");
        const lastMode = localStorage.getItem("apex_last_lookup_mode");
        if (lastQ) {
          const digits = lastQ.replace(/\D/g, "");
          if (lastMode === "utr" && digits.length === 12) utrs.add(digits);
          else if (digits.length >= 10) phones.add(digits.slice(-10));
        }

        const actRaw = localStorage.getItem("apex_active_booking_session");
        if (actRaw) {
          const act = JSON.parse(actRaw);
          if (act.utr) utrs.add(String(act.utr).replace(/\D/g, ""));
          if (act.whatsapp) phones.add(String(act.whatsapp).replace(/\D/g, "").slice(-10));
        }

        const subsRaw = localStorage.getItem("apex_all_submissions");
        if (subsRaw) {
          const subs = JSON.parse(subsRaw);
          if (Array.isArray(subs)) {
            subs.forEach((s: { utr?: string; whatsapp?: string }) => {
              if (s.utr) utrs.add(String(s.utr).replace(/\D/g, ""));
              if (s.whatsapp) phones.add(String(s.whatsapp).replace(/\D/g, "").slice(-10));
            });
          }
        }
      } catch {}

      const phoneVariants: string[] = [];
      phones.forEach((p10) => {
        if (p10.length === 10) phoneVariants.push(p10, `91${p10}`, `+91${p10}`);
      });

      const foundRegs = new Map<
        string,
        { id: string; event_id: string; order_id: string; team_name: string; status: string; slot_number: number | null }
      >();
      const payApprovedOrders = new Set<string>();

      if (utrs.size > 0) {
        const { data: pays } = await supabase
          .from("payments")
          .select("order_id, status")
          .in("utr", Array.from(utrs));
        const ordIds = (pays || []).map((p) => p.order_id).filter(Boolean);
        (pays || []).forEach((p) => {
          if (p.status === "approved") payApprovedOrders.add(p.order_id);
        });
        if (ordIds.length > 0) {
          const { data: regs } = await supabase
            .from("registrations")
            .select("id, event_id, order_id, team_name, status, slot_number")
            .in("order_id", ordIds);
          (regs || []).forEach((r) => foundRegs.set(r.id, r));
        }
      }

      if (phoneVariants.length > 0) {
        const { data: regs } = await supabase
          .from("registrations")
          .select("id, event_id, order_id, team_name, status, slot_number")
          .in("whatsapp", phoneVariants);
        if (regs && regs.length > 0) {
          const ordIds = regs.map((r) => r.order_id).filter(Boolean);
          if (ordIds.length > 0) {
            const { data: pays } = await supabase
              .from("payments")
              .select("order_id, status")
              .in("order_id", ordIds);
            (pays || []).forEach((p) => {
              if (p.status === "approved") payApprovedOrders.add(p.order_id);
            });
          }
          regs.forEach((r) => foundRegs.set(r.id, r));
        }
      }

      // Keep strictly CONFIRMED registrations ONLY
      const confirmedRegs = Array.from(foundRegs.values()).filter(
        (r) => r.status === "confirmed" || r.status === "approved" || payApprovedOrders.has(r.order_id)
      );

      if (confirmedRegs.length === 0) {
        setPlayerLobbies([]);
        setLoading(false);
        return;
      }

      const evIds = Array.from(new Set(confirmedRegs.map((r) => r.event_id)));
      const { data: evRows } = await supabase
        .from("events")
        .select("id, kind, title, starts_at, status, is_slot_list_published, custom_slot_assignments, archived_at")
        .in("id", evIds);

      const evMap = new Map((evRows || []).map((e) => [e.id, e]));

      const entries: PlayerLobbyEntry[] = [];
      confirmedRegs.forEach((r) => {
        const ev = evMap.get(r.event_id);
        if (!ev || isCompletedLobbyRemovedAfter3Am(ev)) return;
        const customSlots = (ev.custom_slot_assignments as Record<string, number>) || {};
        const slot =
          r.slot_number || customSlots[r.id] || customSlots[r.team_name] || null;
        entries.push({
          eventId: ev.id,
          eventTitle: ev.title,
          startsAt: ev.starts_at,
          registrationId: r.id,
          teamName: r.team_name,
          slotNumber: Boolean(ev.is_slot_list_published) || slot ? slot : null,
        });
      });

      entries.sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime());
      setPlayerLobbies(entries);
      setSelectedEventId((prev) => {
        if (requestedEventId && entries.some((e) => e.eventId === requestedEventId)) {
          return requestedEventId;
        }
        if (prev && entries.some((e) => e.eventId === prev)) return prev;
        return entries[0]?.eventId || "";
      });
    } catch {
      setErr("Couldn't load Match Discord. Check your connection and tap Retry.");
    } finally {
      setLoading(false);
    }
  }, [requestedEventId]);

  useEffect(() => {
    loadRoleAndLobbies();
  }, [loadRoleAndLobbies]);

  // Silently keep the lobby list fresh when returning to the app or switching tabs
  useEffect(() => {
    let lastRefresh = 0;
    const refresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastRefresh < 15000) return;
      lastRefresh = now;
      loadRoleAndLobbies({ silent: true });
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadRoleAndLobbies]);

  // Load verified squads for Admin when selectedEventId changes
  useEffect(() => {
    if (!isAdmin || !selectedEventId) {
      setVerifiedSquads([]);
      return;
    }
    const ev = adminLobbies.find((e) => e.id === selectedEventId);
    if (!ev) return;

    supabase
      .from("registrations")
      .select("id, team_name, whatsapp, slot_number, status, created_at")
      .eq("event_id", selectedEventId)
      .in("status", ["confirmed", "approved", "paid"])
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        const customSlots = ev.custom_slot_assignments || {};
        const startSlot = ev.slot_range_start ?? 5;
        const list: VerifiedSquadSummary[] = (data || []).map((r, idx) => ({
          registration_id: r.id,
          team_name: r.team_name,
          whatsapp: r.whatsapp,
          slot_number:
            r.slot_number || customSlots[r.id] || customSlots[r.team_name] || startSlot + idx,
        }));
        setVerifiedSquads(list);
      });
  }, [isAdmin, selectedEventId, adminLobbies]);

  const activeAdminEvent = adminLobbies.find((e) => e.id === selectedEventId);
  const activePlayerLobby = playerLobbies.find((p) => p.eventId === selectedEventId);

  const serverItems: DiscordServerItem[] = isAdmin
    ? adminLobbies.map((ev) => ({
        id: ev.id,
        title: ev.title,
        status: ev.status,
      }))
    : playerLobbies.map((pl) => ({
        id: pl.eventId,
        title: pl.eventTitle,
        slotNumber: pl.slotNumber,
      }));

  return (
    <div className="min-h-screen bg-[#1E1F22] text-white flex flex-col">
      {/* ── Top Bar (Web Only; Native App uses NativeAppShell Header) ── */}
      {!device.isNativeApp && (
      <header className="upr-web-only bg-[#0A1128] border-b border-white/10 px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link href="/" className="flex items-center gap-1.5 font-black text-base text-white shrink-0">
            <span className="text-[#FFB800]">◆</span>
            <span>{ORG_NAME}</span>
          </Link>
          <span className="px-2 py-0.5 rounded-md bg-[#5865F2] text-white text-[10px] font-black uppercase tracking-wider shrink-0">
            {isAdmin ? "Host Discord" : "Match Discord"}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <PlayerNotificationBell isAdmin={isAdmin} />
          {isAdmin && (
            <Link
              href="/admin"
              className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-xs font-black text-amber-300 hover:bg-amber-500/30"
            >
              ⚡ Admin Panel
            </Link>
          )}
          <Link
            href="/my-tournaments"
            className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-slate-200 hover:bg-white/20 hidden sm:inline-block"
          >
            🔑 Room IDP
          </Link>
          <Link
            href="/"
            className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-slate-200 hover:bg-white/20"
          >
            ← Home
          </Link>
        </div>
      </header>
      )}

      {/* ── Main Content ── */}
      <main className="flex-1 p-2 sm:p-4 max-w-7xl w-full mx-auto flex flex-col">
        {err && !loading && (
          <div className="mb-3 rounded-2xl border border-rose-500/40 bg-rose-500/15 p-3 text-xs font-bold text-rose-200 flex items-center justify-between gap-3">
            <span>⚠️ {err}</span>
            <button
              type="button"
              onClick={() => loadRoleAndLobbies()}
              className="shrink-0 rounded-lg bg-rose-500/30 hover:bg-rose-500/50 px-3 py-1.5 font-black text-white cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center py-20 gap-3">
            <div className="w-10 h-10 border-2 border-slate-600 border-t-[#5865F2] rounded-full animate-spin" />
            <p className="text-xs font-bold text-slate-400">Connecting to Match Discord Server…</p>
          </div>
        ) : err ? null : isAdmin && activeAdminEvent ? (
          <LobbyCommsHub
            key={`${activeAdminEvent.id}-${defaultTab}`}
            eventId={activeAdminEvent.id}
            eventTitle={activeAdminEvent.title}
            mode="admin"
            defaultTab={defaultTab}
            verifiedSquads={verifiedSquads}
            servers={serverItems}
            onSelectServer={(id) => setSelectedEventId(id)}
            embedded={true}
          />
        ) : !isAdmin && activePlayerLobby ? (
          <LobbyCommsHub
            key={`${activePlayerLobby.eventId}-${defaultTab}`}
            eventId={activePlayerLobby.eventId}
            eventTitle={activePlayerLobby.eventTitle}
            mode="player"
            defaultTab={defaultTab}
            registrationId={activePlayerLobby.registrationId}
            teamName={activePlayerLobby.teamName}
            slotNumber={activePlayerLobby.slotNumber}
            isConfirmed={true}
            servers={serverItems}
            onSelectServer={(id) => setSelectedEventId(id)}
            embedded={true}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-3xl bg-[#2B2D31] border border-white/10 p-7 text-center space-y-4 shadow-2xl">
              <span className="text-5xl block">🔒</span>
              <h1 className="text-lg font-black text-white">
                {isAdmin ? "No Active Match Lobbies Yet" : "Verified Match Slot Required"}
              </h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                {isAdmin
                  ? "Create or publish a scrim lobby first to open its Discord chat and voice channels."
                  : "Match Discord servers (#general-chat, Private Host DM, and Discord Voice Lounge) are strictly reserved for verified slot buyers of each match. Look up your UTR or book a slot first!"}
              </p>
              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <Link
                  href="/my-tournaments"
                  className="flex-1 py-3 rounded-xl bg-[#FFB800] text-slate-950 font-black text-xs text-center"
                >
                  🔑 Unlock via UTR / Phone
                </Link>
                <Link
                  href="/"
                  className="flex-1 py-3 rounded-xl bg-white/10 text-white font-bold text-xs text-center border border-white/15"
                >
                  Browse Matches →
                </Link>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default function CommsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#1E1F22] flex items-center justify-center">
          <div className="w-10 h-10 border-2 border-slate-600 border-t-[#5865F2] rounded-full animate-spin" />
        </div>
      }
    >
      <CommsHubContent />
    </Suspense>
  );
}
