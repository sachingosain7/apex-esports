"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { VoicePeerState, VoiceRoomPolicy, playAlertTone } from "@/lib/lobbyComms";
import { LobbyWebRTCManager, VoiceSignalPayload, sortVoicePeers } from "@/lib/webrtcVoice";
import { notifyNativeVoiceState, useDeviceProfile } from "@/lib/deviceCompat";
import { buildVoiceShareText, shareContent } from "@/lib/share";
import { SITE_URL } from "@/lib/config";

export interface VoiceJoinParams {
  eventId: string;
  eventTitle: string;
  mode: "player" | "admin";
  myPeerId: string;
  myDisplayName: string;
  slotNumber: number | null;
  registrationId?: string;
}

export interface DirectCallInfo {
  requestId: string;
  remotePeerId: string;
  remoteLabel: string;
  startedAt: number;
}

interface GlobalVoiceContextValue {
  // Currently active voice session (persists across all site routes until Disconnect / End)
  activeEventId: string | null;
  activeEventTitle: string | null;
  inVoiceRoom: boolean;
  activeDirectCall: DirectCallInfo | null;
  isAnyCallActive: boolean;

  // Peers for either active call or currently watched comms room
  voicePeers: Record<string, VoicePeerState>;
  voicePolicy: VoiceRoomPolicy;
  myVoiceMuted: boolean;
  myDeafened: boolean;
  myMicGranted: boolean;
  myListenOnly: boolean;
  voiceNotice: string | null;
  callElapsedSec: number;
  isMinimizedFloat: boolean;

  setVoiceNotice: (msg: string | null) => void;
  setMinimizedFloat: (float: boolean) => void;

  watchCommsRoom: (params: VoiceJoinParams | null) => void;
  joinVoiceRoom: (params: VoiceJoinParams) => Promise<void>;
  leaveVoiceRoom: () => Promise<void>;
  toggleMic: () => Promise<void>;
  toggleDeafen: () => void;
  adminVoiceControl: (
    action: "grant_mic" | "revoke_mic" | "force_mute" | "kick_voice",
    targetPeerId: string
  ) => Promise<void>;
  updateVoicePolicy: (policy: VoiceRoomPolicy) => Promise<void>;

  startDirectCall: (params: VoiceJoinParams, call: DirectCallInfo) => Promise<void>;
  endDirectCall: () => Promise<void>;
}

const GlobalVoiceContext = createContext<GlobalVoiceContextValue | null>(null);

export function useGlobalVoice() {
  const ctx = useContext(GlobalVoiceContext);
  if (!ctx) {
    throw new Error("useGlobalVoice must be used inside GlobalVoiceProvider");
  }
  return ctx;
}

function formatDuration(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function GlobalVoiceProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const device = useDeviceProfile();

  const [watchedParams, setWatchedParams] = useState<VoiceJoinParams | null>(null);
  const [activeParams, setActiveParams] = useState<VoiceJoinParams | null>(null);

  const [inVoiceRoom, setInVoiceRoom] = useState(false);
  const [activeDirectCall, setActiveDirectCall] = useState<DirectCallInfo | null>(null);
  const [voicePeers, setVoicePeers] = useState<Record<string, VoicePeerState>>({});
  const [voicePolicy, setVoicePolicy] = useState<VoiceRoomPolicy>("open");
  const [myVoiceMuted, setMyVoiceMuted] = useState(false);
  const [myDeafened, setMyDeafened] = useState(false);
  const [myMicGranted, setMyMicGranted] = useState(true);
  const [myListenOnly, setMyListenOnly] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  const [callElapsedSec, setCallElapsedSec] = useState(0);

  // Floating Mini-Window State (auto-appears when off /comms OR minimized on /comms)
  const [isMinimizedFloat, setIsMinimizedFloat] = useState(false);
  const [isExpandedFloat, setIsExpandedFloat] = useState(false);

  // Draggable floating position (persisted for current session)
  const [floatPos, setFloatPos] = useState<{ x: number; y: number } | null>(null);
  const [isDraggingFloat, setIsDraggingFloat] = useState(false);
  const dragStartRef = useRef<{ ptrX: number; ptrY: number; boxX: number; boxY: number } | null>(null);
  const floatCardRef = useRef<HTMLDivElement>(null);

  // Live WebRTC & Realtime Refs
  const channelRef = useRef<RealtimeChannel | null>(null);
  const webrtcRef = useRef<LobbyWebRTCManager | null>(null);
  const connectedChannelEventRef = useRef<string | null>(null);
  const activeParamsRef = useRef<VoiceJoinParams | null>(null);
  const inVoiceRoomRef = useRef(false);
  const voicePolicyRef = useRef<VoiceRoomPolicy>("open");
  const myVoiceStateRef = useRef({
    muted: false,
    micGranted: true,
    handRaised: false,
    listenOnly: false,
    speaking: false,
  });

  useEffect(() => {
    activeParamsRef.current = activeParams;
  }, [activeParams]);

  useEffect(() => {
    inVoiceRoomRef.current = inVoiceRoom;
  }, [inVoiceRoom]);

  useEffect(() => {
    voicePolicyRef.current = voicePolicy;
  }, [voicePolicy]);

  const isAnyCallActive = inVoiceRoom || Boolean(activeDirectCall);
  const targetSessionParams = activeParams || watchedParams;

  // Call duration timer
  useEffect(() => {
    if (!isAnyCallActive || !callStartedAt) {
      setCallElapsedSec(0);
      return;
    }
    setCallElapsedSec(Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000)));
    const timer = setInterval(() => {
      setCallElapsedSec(Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [isAnyCallActive, callStartedAt]);

  // Notify Android native APK wrapper + Browser MediaSession API so audio survives backgrounding
  useEffect(() => {
    const label = activeDirectCall
      ? `${activeDirectCall.remoteLabel} · Direct Voice`
      : activeParams?.eventTitle || "Uprising Lobby Voice";

    notifyNativeVoiceState(isAnyCallActive, label);

    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try {
        if (isAnyCallActive) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: label,
            artist: "Uprising Esports Voice Comms",
            album: "Live Match Room",
            artwork: [{ src: "/uprising-logo.jpg", sizes: "512x512", type: "image/jpeg" }],
          });
          navigator.mediaSession.playbackState = "playing";
        } else {
          navigator.mediaSession.playbackState = "none";
        }
      } catch {}
    }
  }, [isAnyCallActive, activeDirectCall, activeParams?.eventTitle]);

  const syncMyPresence = useCallback(
    async (overrides?: Partial<typeof myVoiceStateRef.current>, joined?: boolean) => {
      const ch = channelRef.current;
      const params = activeParamsRef.current || watchedParams;
      if (!ch || !params) return;

      const isAdmin = params.mode === "admin";
      const merged = { ...myVoiceStateRef.current, ...overrides };
      myVoiceStateRef.current = merged;

      const isJoined = joined !== undefined ? joined : inVoiceRoomRef.current;
      try {
        await ch.track({
          peerId: params.myPeerId,
          teamName: params.myDisplayName,
          slotNumber: isAdmin ? null : params.slotNumber,
          role: isAdmin ? "admin" : "captain",
          inVoice: isJoined,
          isMuted: merged.muted,
          hasMicPermission: isAdmin ? true : merged.micGranted,
          handRaised: merged.handRaised,
          isSpeaking: merged.speaking,
          listenOnly: merged.listenOnly,
          joinedAt: new Date().toISOString(),
        });
      } catch {}
    },
    [watchedParams]
  );

  // Maintain single persistent voice channel for activeParams (never drops while browsing!)
  // or watchedParams when browsing /comms before joining
  const targetEventId = activeParams?.eventId || watchedParams?.eventId || null;
  const targetPeerId = activeParams?.myPeerId || watchedParams?.myPeerId || null;
  const targetMode = activeParams?.mode || watchedParams?.mode || "player";

  useEffect(() => {
    if (!targetEventId || !targetPeerId) {
      if (!activeParams && channelRef.current) {
        webrtcRef.current?.destroyAll();
        webrtcRef.current = null;
        channelRef.current.unsubscribe();
        channelRef.current = null;
        connectedChannelEventRef.current = null;
        setVoicePeers({});
      }
      return;
    }

    // If an active call is running on a different event while browsing /comms for another event,
    // keep the live active call channel untouched so the call NEVER cuts off!
    if (activeParams && connectedChannelEventRef.current === activeParams.eventId) {
      return;
    }

    // Clean up previous idle watch channel before switching
    if (channelRef.current) {
      webrtcRef.current?.destroyAll();
      channelRef.current.unsubscribe();
      channelRef.current = null;
      connectedChannelEventRef.current = null;
    }

    const manager = new LobbyWebRTCManager(targetPeerId, {
      onLocalSpeaking: (speaking) => {
        if (myVoiceStateRef.current.speaking !== speaking) {
          syncMyPresence({ speaking });
        }
      },
      onRemoteSpeaking: (remoteId, speaking) => {
        setVoicePeers((prev) => {
          const target = prev[remoteId];
          if (!target || target.isSpeaking === speaking) return prev;
          return { ...prev, [remoteId]: { ...target, isSpeaking: speaking } };
        });
      },
    });
    webrtcRef.current = manager;

    const ch = supabase.channel(`lobby-voice-live:${targetEventId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: targetPeerId },
      },
    });
    channelRef.current = ch;
    connectedChannelEventRef.current = targetEventId;
    manager.setChannel(ch);

    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState();
      const nextPeers: Record<string, VoicePeerState> = {};

      Object.values(state).forEach((entries) => {
        if (!Array.isArray(entries)) return;
        entries.forEach((raw) => {
          const p = raw as unknown as VoicePeerState & { inVoice?: boolean };
          if (p && p.inVoice && p.peerId) {
            nextPeers[p.peerId] = {
              peerId: p.peerId,
              teamName: p.teamName || "Squad",
              slotNumber: p.slotNumber ?? null,
              role: p.role || "captain",
              isMuted: Boolean(p.isMuted),
              hasMicPermission: Boolean(p.hasMicPermission),
              handRaised: Boolean(p.handRaised),
              isSpeaking: Boolean(p.isSpeaking),
              listenOnly: Boolean(p.listenOnly),
              joinedAt: p.joinedAt || new Date().toISOString(),
            };
          }
        });
      });

      setVoicePeers(nextPeers);

      const curPeer = activeParamsRef.current?.myPeerId || targetPeerId;
      if (inVoiceRoomRef.current && webrtcRef.current && curPeer) {
        Object.keys(nextPeers).forEach((remoteId) => {
          if (remoteId !== curPeer && curPeer < remoteId) {
            webrtcRef.current?.initiateConnection("stage", remoteId).catch(() => {});
          }
        });
      }
    });

    ch.on("broadcast", { event: "voice_policy_update" }, ({ payload }) => {
      const data = payload as { voicePolicy?: VoiceRoomPolicy };
      if (data?.voicePolicy) {
        setVoicePolicy(data.voicePolicy);
        const curIsAdmin = activeParamsRef.current?.mode === "admin" || targetMode === "admin";
        if (!curIsAdmin && data.voicePolicy === "open") {
          setMyMicGranted(true);
          syncMyPresence({ micGranted: true });
        } else if (!curIsAdmin && data.voicePolicy === "locked") {
          setMyMicGranted(false);
          setMyVoiceMuted(true);
          webrtcRef.current?.setMicEnabled(false);
          syncMyPresence({ micGranted: false, muted: true, speaking: false });
        }
      }
    });

    ch.on("broadcast", { event: "voice_control" }, ({ payload }) => {
      const ctrl = payload as {
        action: "grant_mic" | "revoke_mic" | "force_mute" | "kick_voice";
        targetPeerId: string;
      };
      const curPeer = activeParamsRef.current?.myPeerId || targetPeerId;
      if (!ctrl || ctrl.targetPeerId !== curPeer) return;

      if (ctrl.action === "grant_mic") {
        playAlertTone("call_granted");
        setMyMicGranted(true);
        setMyVoiceMuted(false);
        webrtcRef.current?.setMicEnabled(true);
        setVoiceNotice("🎤 Host unmuted you! You can talk now.");
        syncMyPresence({ micGranted: true, handRaised: false, muted: false });
      } else if (ctrl.action === "revoke_mic" || ctrl.action === "force_mute") {
        setMyMicGranted(ctrl.action === "revoke_mic" ? false : myVoiceStateRef.current.micGranted);
        setMyVoiceMuted(true);
        webrtcRef.current?.setMicEnabled(false);
        setVoiceNotice("🔇 Host muted your mic.");
        syncMyPresence({
          micGranted: ctrl.action === "revoke_mic" ? false : myVoiceStateRef.current.micGranted,
          muted: true,
          speaking: false,
        });
      } else if (ctrl.action === "kick_voice") {
        webrtcRef.current?.closeScope("stage");
        setInVoiceRoom(false);
        inVoiceRoomRef.current = false;
        setActiveParams(null);
        setCallStartedAt(null);
        setMyVoiceMuted(true);
        setVoiceNotice("👢 Host disconnected you from Voice Lounge.");
        syncMyPresence({ muted: true, speaking: false, handRaised: false }, false);
      }
    });

    ch.on("broadcast", { event: "voice_signal" }, ({ payload }) => {
      webrtcRef.current?.handleSignal(payload as VoiceSignalPayload).catch(() => {});
    });

    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        await syncMyPresence({}, inVoiceRoomRef.current);
      }
    });

    return () => {
      // Only destroy channel if NO call is currently active on this event
      if (!activeParamsRef.current || activeParamsRef.current.eventId !== targetEventId) {
        manager.destroyAll();
        ch.unsubscribe();
        if (channelRef.current === ch) {
          channelRef.current = null;
          connectedChannelEventRef.current = null;
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetEventId, targetPeerId]);

  const watchCommsRoom = useCallback((params: VoiceJoinParams | null) => {
    setWatchedParams(params);
  }, []);

  const joinVoiceRoom = useCallback(
    async (params: VoiceJoinParams) => {
      setVoiceNotice(null);
      setActiveParams(params);
      activeParamsRef.current = params;

      // Ensure channel matches requested event
      if (connectedChannelEventRef.current !== params.eventId) {
        setWatchedParams(params);
      }

      const isAdmin = params.mode === "admin";
      const canSpeak = isAdmin || voicePolicyRef.current === "open";
      const startMuted = !canSpeak;

      const res = await webrtcRef.current?.acquireMicrophone(startMuted);
      const listenOnly = Boolean(res?.listenOnly);
      if (res?.error) setVoiceNotice(res.error);

      setMyListenOnly(listenOnly);
      setMyMicGranted(canSpeak && !listenOnly);
      setMyVoiceMuted(startMuted || listenOnly);
      setInVoiceRoom(true);
      inVoiceRoomRef.current = true;
      setCallStartedAt((prev) => prev || Date.now());
      setIsMinimizedFloat(false);
      playAlertTone("join");

      await syncMyPresence(
        {
          muted: startMuted || listenOnly,
          micGranted: canSpeak && !listenOnly,
          handRaised: false,
          listenOnly,
        },
        true
      );

      Object.keys(voicePeers).forEach((remoteId) => {
        if (remoteId !== params.myPeerId && params.myPeerId < remoteId) {
          webrtcRef.current?.initiateConnection("stage", remoteId).catch(() => {});
        }
      });
    },
    [syncMyPresence, voicePeers]
  );

  const leaveVoiceRoom = useCallback(async () => {
    webrtcRef.current?.closeScope("stage");
    setInVoiceRoom(false);
    inVoiceRoomRef.current = false;
    setMyVoiceMuted(false);
    await syncMyPresence({ muted: true, handRaised: false, speaking: false }, false);
    if (!activeDirectCall) {
      setCallStartedAt(null);
      setActiveParams(null);
      setIsMinimizedFloat(false);
      setIsExpandedFloat(false);
    }
  }, [activeDirectCall, syncMyPresence]);

  const toggleMic = useCallback(async () => {
    if (myListenOnly) {
      setVoiceNotice("Allow microphone in browser/app settings to speak.");
      return;
    }
    const isAdmin = activeParamsRef.current?.mode === "admin" || watchedParams?.mode === "admin";
    if (!isAdmin && voicePolicyRef.current === "locked" && !activeDirectCall) {
      setVoiceNotice("🔒 Voice Lounge is locked to Host Announcements Only.");
      return;
    }
    const nextMuted = !myVoiceMuted;
    setMyVoiceMuted(nextMuted);
    webrtcRef.current?.setMicEnabled(!nextMuted);
    await syncMyPresence({ muted: nextMuted, speaking: false });
  }, [activeDirectCall, myListenOnly, myVoiceMuted, syncMyPresence, watchedParams?.mode]);

  const toggleDeafen = useCallback(() => {
    const next = !myDeafened;
    setMyDeafened(next);
    webrtcRef.current?.setDeafened(next);
  }, [myDeafened]);

  const adminVoiceControl = useCallback(
    async (
      action: "grant_mic" | "revoke_mic" | "force_mute" | "kick_voice",
      targetId: string
    ) => {
      const isAdmin = activeParamsRef.current?.mode === "admin" || watchedParams?.mode === "admin";
      if (!isAdmin) return;
      await channelRef.current?.send({
        type: "broadcast",
        event: "voice_control",
        payload: { action, targetPeerId: targetId },
      });
    },
    [watchedParams?.mode]
  );

  const updateVoicePolicy = useCallback(
    async (policy: VoiceRoomPolicy) => {
      const isAdmin = activeParamsRef.current?.mode === "admin" || watchedParams?.mode === "admin";
      if (!isAdmin) return;
      setVoicePolicy(policy);
      await channelRef.current?.send({
        type: "broadcast",
        event: "voice_policy_update",
        payload: { voicePolicy: policy },
      });
    },
    [watchedParams?.mode]
  );

  const startDirectCall = useCallback(
    async (params: VoiceJoinParams, call: DirectCallInfo) => {
      setActiveParams(params);
      activeParamsRef.current = params;
      setWatchedParams(params);

      const res = await webrtcRef.current?.acquireMicrophone(false);
      if (res?.error) setVoiceNotice(res.error);
      if (!res?.listenOnly) {
        webrtcRef.current?.setMicEnabled(true);
      }
      setMyListenOnly(Boolean(res?.listenOnly));
      setMyVoiceMuted(Boolean(res?.listenOnly));
      setActiveDirectCall(call);
      setCallStartedAt((prev) => prev || Date.now());
      await webrtcRef.current?.initiateConnection("direct", call.remotePeerId).catch(() => {});
    },
    []
  );

  const endDirectCall = useCallback(async () => {
    webrtcRef.current?.closeScope("direct");
    setActiveDirectCall(null);
    if (!inVoiceRoomRef.current) {
      setCallStartedAt(null);
      setActiveParams(null);
      setIsMinimizedFloat(false);
      setIsExpandedFloat(false);
    }
  }, []);

  // Cleanup only if the entire site unmounts
  useEffect(() => {
    return () => {
      webrtcRef.current?.destroyAll();
      channelRef.current?.unsubscribe();
    };
  }, []);

  // Show Floating Voice Window whenever a call is active AND user is either off /comms or minimized
  const isOnCommsPage = pathname?.startsWith("/comms");
  const showFloatingWindow = isAnyCallActive && (!isOnCommsPage || isMinimizedFloat);

  const sortedPeers = useMemo(() => sortVoicePeers(Object.values(voicePeers)), [voicePeers]);
  const speakingPeers = useMemo(
    () => sortedPeers.filter((p) => p.isSpeaking),
    [sortedPeers]
  );

  // Drag handlers for Floating Mini-Window
  const handleFloatPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    const rect = floatCardRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragStartRef.current = {
      ptrX: e.clientX,
      ptrY: e.clientY,
      boxX: rect.left,
      boxY: rect.top,
    };
    setIsDraggingFloat(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleFloatPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || !floatCardRef.current) return;
    const dx = e.clientX - dragStartRef.current.ptrX;
    const dy = e.clientY - dragStartRef.current.ptrY;
    const rect = floatCardRef.current.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - rect.height - 8);
    setFloatPos({
      x: Math.max(8, Math.min(maxX, dragStartRef.current.boxX + dx)),
      y: Math.max(8, Math.min(maxY, dragStartRef.current.boxY + dy)),
    });
  };

  const handleFloatPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartRef.current = null;
    setIsDraggingFloat(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const handleTerminateAllVoice = async () => {
    if (activeDirectCall) await endDirectCall();
    if (inVoiceRoom) await leaveVoiceRoom();
  };

  const value: GlobalVoiceContextValue = {
    activeEventId: activeParams?.eventId || null,
    activeEventTitle: activeParams?.eventTitle || null,
    inVoiceRoom,
    activeDirectCall,
    isAnyCallActive,
    voicePeers,
    voicePolicy,
    myVoiceMuted,
    myDeafened,
    myMicGranted,
    myListenOnly,
    voiceNotice,
    callElapsedSec,
    isMinimizedFloat,
    setVoiceNotice,
    setMinimizedFloat: setIsMinimizedFloat,
    watchCommsRoom,
    joinVoiceRoom,
    leaveVoiceRoom,
    toggleMic,
    toggleDeafen,
    adminVoiceControl,
    updateVoicePolicy,
    startDirectCall,
    endDirectCall,
  };

  return (
    <GlobalVoiceContext.Provider value={value}>
      {children}

      {/* ── Persistent Floating Voice Window (Google Meet / Discord PiP style across entire website!) ── */}
      {showFloatingWindow && (
        <div
          ref={floatCardRef}
          onPointerDown={handleFloatPointerDown}
          onPointerMove={handleFloatPointerMove}
          onPointerUp={handleFloatPointerUp}
          onPointerCancel={handleFloatPointerUp}
          style={
            floatPos
              ? {
                  position: "fixed",
                  left: `${floatPos.x}px`,
                  top: `${floatPos.y}px`,
                  zIndex: 80,
                  touchAction: "none",
                }
              : {
                  position: "fixed",
                  top:
                    device.isNativeApp || device.formFactor === "mobile"
                      ? "calc(64px + env(safe-area-inset-top))"
                      : "76px",
                  right: "12px",
                  zIndex: 80,
                  touchAction: "none",
                }
          }
          className={`upr-pop-overlay upr-glass-dark w-[calc(100vw-24px)] max-w-[300px] sm:max-w-[330px] rounded-2xl border border-emerald-400/45 text-white shadow-2xl shadow-black/75 select-none overflow-hidden ${
            isDraggingFloat ? "ring-2 ring-[#FFB800] cursor-grabbing" : "cursor-grab"
          }`}
        >
          {/* Compact Live Call Bar */}
          <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-slate-400 text-xs font-mono shrink-0" title="Drag anywhere">
                ⠿
              </span>
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-black text-white truncate">
                  {activeDirectCall
                    ? activeDirectCall.remoteLabel
                    : targetSessionParams?.eventTitle || "Lobby Voice"}
                </p>
                <p className="text-[10px] text-emerald-300 font-mono font-bold upr-tabular truncate">
                  LIVE · {formatDuration(callElapsedSec)} · {sortedPeers.length} in call
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsExpandedFloat((v) => !v)}
              className="rounded-lg bg-white/10 hover:bg-white/20 px-2 py-1 text-[10px] font-black text-slate-200 cursor-pointer shrink-0"
              title={isExpandedFloat ? "Collapse voice panel" : "Show participants & shortcuts"}
            >
              {isExpandedFloat ? "▴ Hide" : "▾ View"}
            </button>
          </div>

          {/* Live Active Speaker Indicator */}
          <div className="px-3.5 py-1.5 bg-black/25 text-[10px] font-semibold text-slate-200 flex items-center justify-between gap-2">
            <span className="truncate">
              {speakingPeers.length > 0
                ? `🗣️ ${speakingPeers
                    .slice(0, 2)
                    .map((p) => (p.slotNumber ? `#${p.slotNumber} ${p.teamName}` : p.teamName))
                    .join(", ")}`
                : myVoiceMuted
                ? "🔇 Your mic is muted"
                : "🎙️ Call stays active while browsing"}
            </span>
          </div>

          {/* Expanded Mini Roster + Navigation Shortcuts */}
          {isExpandedFloat && (
            <div className="px-3.5 py-2.5 border-t border-white/10 space-y-2.5 max-h-56 overflow-y-auto bg-black/20">
              <div className="space-y-1">
                <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">
                  Participants in Voice ({sortedPeers.length})
                </p>
                {sortedPeers.length === 0 ? (
                  <p className="text-[11px] text-slate-400">Connecting audio peers…</p>
                ) : (
                  <div className="space-y-1">
                    {sortedPeers.map((peer) => (
                      <div
                        key={peer.peerId}
                        className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] ${
                          peer.isSpeaking
                            ? "bg-emerald-500/20 border border-emerald-400/40 text-white"
                            : "bg-white/5 text-slate-300"
                        }`}
                      >
                        <span className="font-bold truncate">
                          {peer.role === "admin"
                            ? "👑 HOST / OWNER"
                            : peer.slotNumber
                            ? `Slot #${peer.slotNumber} · ${peer.teamName}`
                            : peer.teamName}
                        </span>
                        <span className="shrink-0">
                          {peer.isSpeaking ? "🗣️" : peer.isMuted ? "🔇" : "🎤"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <Link
                  href={`/comms${activeParams?.eventId ? `?event=${activeParams.eventId}&tab=voice` : ""}`}
                  onClick={() => setIsMinimizedFloat(false)}
                  className="flex-1 text-center rounded-lg bg-[#5865F2] hover:bg-[#4752C4] text-white font-black py-1.5 text-[10px] transition-colors"
                >
                  💬 Open Full Chat
                </Link>
                {activeParams?.eventId && (
                  <button
                    type="button"
                    onClick={() =>
                      shareContent({
                        title: `${activeParams.eventTitle} — Voice Chat`,
                        text: buildVoiceShareText({
                          lobbyTitle: activeParams.eventTitle,
                          eventId: activeParams.eventId,
                          channelTab: "voice",
                        }),
                        url: `${SITE_URL}/comms?event=${encodeURIComponent(activeParams.eventId)}&tab=voice`,
                      })
                    }
                    className="rounded-lg bg-emerald-500/20 border border-emerald-400/40 hover:bg-emerald-500/30 text-emerald-200 font-black px-2.5 py-1.5 text-[10px] transition-colors cursor-pointer"
                    title="Share voice chat invite link"
                  >
                    📤 Share
                  </button>
                )}
                <Link
                  href="/my-tournaments"
                  className="flex-1 text-center rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold py-1.5 text-[10px] transition-colors"
                >
                  🔑 My IDP
                </Link>
              </div>
            </div>
          )}

          {/* Bottom Tactile Control Dock (Mute / Speaker / Return / Red Hangup) */}
          <div className="p-2 bg-[#070D1F]/90 flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMic}
              className={`flex-1 py-2 rounded-xl text-[11px] font-black cursor-pointer transition-colors ${
                myVoiceMuted
                  ? "bg-white/10 text-slate-300 hover:bg-white/20"
                  : "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
              }`}
            >
              {myVoiceMuted ? "🔇 Unmute" : "🎤 Mic On"}
            </button>
            <button
              type="button"
              onClick={toggleDeafen}
              className={`px-2.5 py-2 rounded-xl text-[11px] font-black cursor-pointer transition-colors ${
                myDeafened
                  ? "bg-amber-500 text-slate-950"
                  : "bg-white/10 text-slate-200 hover:bg-white/20"
              }`}
              title={myDeafened ? "Unmute speakers" : "Mute incoming audio"}
            >
              {myDeafened ? "🔕" : "🔊"}
            </button>
            {!isOnCommsPage && (
              <Link
                href={`/comms${activeParams?.eventId ? `?event=${activeParams.eventId}` : ""}`}
                className="px-2.5 py-2 rounded-xl bg-[#5865F2] hover:bg-[#4752C4] text-white text-[11px] font-black transition-colors"
                title="Open Lobby Discord Comms"
              >
                💬
              </Link>
            )}
            {device.isNativeApp && (
              <button
                type="button"
                onClick={() => window.UprisingNative?.enterPipMode?.()}
                className="px-2.5 py-2 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[11px] font-black cursor-pointer"
                title="Float Voice Window Over Other Apps (PiP)"
              >
                🪟
              </button>
            )}
            <button
              type="button"
              onClick={handleTerminateAllVoice}
              className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-black cursor-pointer transition-colors"
              title="End Voice Call"
            >
              📵 End
            </button>
          </div>
        </div>
      )}
    </GlobalVoiceContext.Provider>
  );
}
