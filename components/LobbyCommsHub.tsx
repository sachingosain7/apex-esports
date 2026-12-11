"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  ISSUE_TAG_META,
  IssueTag,
  LobbyChannelType,
  LobbyMessage,
  VerifiedSquadSummary,
  VoiceCallRequest,
  VoicePeerState,
  VoiceRoomPolicy,
  createUuid,
  fetchLobbyMessages,
  fetchVoiceRequests,
  formatChatTime,
  persistLobbyMessage,
  persistVoiceRequest,
  playAlertTone,
  saveCachedMessages,
  saveCachedVoiceRequests,
  updateMessagePinOrDelete,
  uploadChatPhoto,
} from "@/lib/lobbyComms";
import { LobbyWebRTCManager, VoiceSignalPayload, sortVoicePeers } from "@/lib/webrtcVoice";

export interface LobbyCommsHubProps {
  eventId: string;
  eventTitle: string;
  mode: "player" | "admin";
  // Player-specific verified identity
  registrationId?: string;
  teamName?: string;
  slotNumber?: number | null;
  isConfirmed?: boolean;
  // Admin-specific squad list for initiating DMs
  verifiedSquads?: VerifiedSquadSummary[];
  // UI presentation
  embedded?: boolean;
  onClose?: () => void;
  defaultTab?: "general" | "private" | "voice";
  onIncomingCallNotify?: (req: VoiceCallRequest) => void;
}

export function LobbyCommsHub({
  eventId,
  eventTitle,
  mode,
  registrationId,
  teamName = "Registered Squad",
  slotNumber = null,
  isConfirmed = false,
  verifiedSquads = [],
  embedded = false,
  onClose,
  defaultTab = "general",
  onIncomingCallNotify,
}: LobbyCommsHubProps) {
  const isAdmin = mode === "admin";
  const myPeerId = isAdmin ? "HOST_ADMIN" : registrationId || `guest_${eventId}`;
  const myDisplayName = isAdmin ? "HOST / ADMIN" : teamName;

  // Navigation Tabs inside this Lobby Comms Hub
  const [activeTab, setActiveTab] = useState<"general" | "private" | "voice">(defaultTab);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  // Chat & Media State
  const [messages, setMessages] = useState<LobbyMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(true);
  const [draftText, setDraftText] = useState("");
  const [selectedIssueTag, setSelectedIssueTag] = useState<IssueTag | null>(null);
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const [pendingPhotoPreview, setPendingPhotoPreview] = useState<string | null>(null);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [isGeneralMuted, setIsGeneralMuted] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Private DM State (Admin can pick which verified squad to chat with)
  const [selectedPrivateSquadId, setSelectedPrivateSquadId] = useState<string>(
    isAdmin ? verifiedSquads[0]?.registration_id || "" : registrationId || ""
  );

  // Unread Counters
  const [unreadGeneral, setUnreadGeneral] = useState(0);
  const [unreadPrivateMap, setUnreadPrivateMap] = useState<Record<string, number>>({});

  // Voice & Permission Call State
  const [voicePolicy, setVoicePolicy] = useState<VoiceRoomPolicy>("stage");
  const [hostDndCalls, setHostDndCalls] = useState(false);
  const [voiceRequests, setVoiceRequests] = useState<VoiceCallRequest[]>([]);
  const [callReasonInput, setCallReasonInput] = useState("Someone else is sitting in my slot!");
  const [voicePeers, setVoicePeers] = useState<Record<string, VoicePeerState>>({});
  const [inVoiceRoom, setInVoiceRoom] = useState(false);
  const [myVoiceMuted, setMyVoiceMuted] = useState(true);
  const [myDeafened, setMyDeafened] = useState(false);
  const [myHandRaised, setMyHandRaised] = useState(false);
  const [myMicGranted, setMyMicGranted] = useState(isAdmin);
  const [myListenOnly, setMyListenOnly] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  // Active 1-on-1 Permission-Gated Call State
  const [activeDirectCall, setActiveDirectCall] = useState<{
    requestId: string;
    remotePeerId: string;
    remoteLabel: string;
    startedAt: number;
    muted: boolean;
  } | null>(null);
  const [callElapsedSec, setCallElapsedSec] = useState(0);

  // Refs
  const channelRef = useRef<RealtimeChannel | null>(null);
  const webrtcRef = useRef<LobbyWebRTCManager | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const activeTabRef = useRef(activeTab);
  const selectedPrivateRef = useRef(selectedPrivateSquadId);
  const messagesRef = useRef<LobbyMessage[]>([]);
  const voiceRequestsRef = useRef<VoiceCallRequest[]>([]);
  const inVoiceRoomRef = useRef(inVoiceRoom);
  const myVoiceStateRef = useRef({
    muted: true,
    micGranted: isAdmin,
    handRaised: false,
    listenOnly: false,
    speaking: false,
  });

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (activeTab === "general") setUnreadGeneral(0);
    if (activeTab === "private" && selectedPrivateSquadId) {
      setUnreadPrivateMap((prev) => ({ ...prev, [selectedPrivateSquadId]: 0 }));
    }
  }, [activeTab, selectedPrivateSquadId]);

  useEffect(() => {
    selectedPrivateRef.current = selectedPrivateSquadId;
  }, [selectedPrivateSquadId]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    voiceRequestsRef.current = voiceRequests;
  }, [voiceRequests]);

  useEffect(() => {
    inVoiceRoomRef.current = inVoiceRoom;
  }, [inVoiceRoom]);

  // Keep verifiedSquads default selection updated for Admin
  useEffect(() => {
    if (isAdmin && !selectedPrivateSquadId && verifiedSquads.length > 0) {
      setSelectedPrivateSquadId(verifiedSquads[0].registration_id);
    }
  }, [isAdmin, verifiedSquads, selectedPrivateSquadId]);

  // Direct call duration ticker
  useEffect(() => {
    if (!activeDirectCall) {
      setCallElapsedSec(0);
      return;
    }
    const timer = setInterval(() => {
      setCallElapsedSec(Math.floor((Date.now() - activeDirectCall.startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [activeDirectCall]);

  // Strictly block unverified non-admin players
  const hasVerifiedAccess = isAdmin || (isConfirmed && Boolean(registrationId) && Boolean(eventId));

  // Sync our own voice presence state into channel
  const syncMyPresence = useCallback(
    async (overrides?: Partial<typeof myVoiceStateRef.current>, joined?: boolean) => {
      const ch = channelRef.current;
      if (!ch) return;
      const merged = { ...myVoiceStateRef.current, ...overrides };
      myVoiceStateRef.current = merged;

      const isJoined = joined !== undefined ? joined : inVoiceRoomRef.current;
      try {
        await ch.track({
          peerId: myPeerId,
          teamName: myDisplayName,
          slotNumber: isAdmin ? null : slotNumber,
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
    [isAdmin, myDisplayName, myPeerId, slotNumber]
  );

  // Initialize WebRTC Manager once
  useEffect(() => {
    if (!hasVerifiedAccess) return;
    const manager = new LobbyWebRTCManager(myPeerId, {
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
    return () => {
      manager.destroyAll();
      webrtcRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, myPeerId, hasVerifiedAccess]);

  // Connect to Supabase Realtime Channel & Load Persistent History
  useEffect(() => {
    if (!hasVerifiedAccess || !eventId) return;

    let cancelled = false;
    setLoadingMsgs(true);

    Promise.all([fetchLobbyMessages(eventId), fetchVoiceRequests(eventId)]).then(
      ([msgs, reqs]) => {
        if (cancelled) return;
        setMessages(msgs);
        setVoiceRequests(reqs);
        setLoadingMsgs(false);
      }
    );

    const ch = supabase.channel(`lobby-comms:${eventId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: myPeerId },
      },
    });

    channelRef.current = ch;
    webrtcRef.current?.setChannel(ch);

    // 1. Presence: Track online users & live Discord voice room peers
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

      // Connect WebRTC mesh for newly arrived peers if we are in the Discord Voice Room
      if (inVoiceRoomRef.current && webrtcRef.current) {
        Object.keys(nextPeers).forEach((remoteId) => {
          if (remoteId !== myPeerId && myPeerId < remoteId) {
            webrtcRef.current?.initiateConnection("stage", remoteId).catch(() => {});
          }
        });
      }
    });

    // 2. Chat Message Broadcast
    ch.on("broadcast", { event: "chat_message" }, ({ payload }) => {
      const msg = payload as LobbyMessage;
      if (!msg || msg.event_id !== eventId) return;

      // Privacy filter: captains only accept General messages OR Private DMs meant for them
      if (
        msg.channel_type === "private" &&
        !isAdmin &&
        msg.target_reg_id !== registrationId
      ) {
        return;
      }

      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        const next = [...prev, msg];
        saveCachedMessages(eventId, next);
        return next;
      });

      // Play subtle alert & bump unread badge
      playAlertTone("message");
      if (msg.channel_type === "general" && activeTabRef.current !== "general") {
        setUnreadGeneral((c) => c + 1);
      } else if (msg.channel_type === "private") {
        const threadKey = msg.target_reg_id || "";
        if (
          activeTabRef.current !== "private" ||
          (isAdmin && selectedPrivateRef.current !== threadKey)
        ) {
          setUnreadPrivateMap((prev) => ({
            ...prev,
            [threadKey]: (prev[threadKey] || 0) + 1,
          }));
        }
      }
    });

    // 3. Chat Moderation (Pin, Delete, General Mute)
    ch.on("broadcast", { event: "chat_moderate" }, ({ payload }) => {
      const data = payload as {
        action: "pin" | "unpin" | "delete" | "mute_general" | "unmute_general";
        messageId?: string;
      };
      if (!data) return;

      if (data.action === "mute_general") {
        setIsGeneralMuted(true);
      } else if (data.action === "unmute_general") {
        setIsGeneralMuted(false);
      } else if (data.messageId) {
        setMessages((prev) => {
          const next = prev
            .map((m) => {
              if (m.id !== data.messageId) return m;
              if (data.action === "pin") return { ...m, is_pinned: true };
              if (data.action === "unpin") return { ...m, is_pinned: false };
              if (data.action === "delete") return { ...m, is_deleted: true };
              return m;
            })
            .filter((m) => !m.is_deleted);
          saveCachedMessages(eventId, next);
          return next;
        });
      }
    });

    // 4. Peer History Sync (ensures live sync even before SQL migration is run)
    ch.on("broadcast", { event: "history_sync_request" }, () => {
      if (messagesRef.current.length > 0 || voiceRequestsRef.current.length > 0) {
        ch.send({
          type: "broadcast",
          event: "history_sync_response",
          payload: {
            messages: messagesRef.current.filter(
              (m) => m.channel_type === "general" || isAdmin
            ),
            voiceRequests: voiceRequestsRef.current,
            voicePolicy,
            hostDndCalls,
            isGeneralMuted,
          },
        });
      }
    });

    ch.on("broadcast", { event: "history_sync_response" }, ({ payload }) => {
      const data = payload as {
        messages?: LobbyMessage[];
        voiceRequests?: VoiceCallRequest[];
        voicePolicy?: VoiceRoomPolicy;
        hostDndCalls?: boolean;
        isGeneralMuted?: boolean;
      };
      if (!data) return;
      if (Array.isArray(data.messages) && data.messages.length > 0) {
        setMessages((prev) => {
          const map = new Map<string, LobbyMessage>();
          prev.forEach((m) => map.set(m.id, m));
          data.messages!.forEach((m) => {
            if (m.channel_type === "general" || isAdmin || m.target_reg_id === registrationId) {
              map.set(m.id, m);
            }
          });
          return Array.from(map.values())
            .filter((m) => !m.is_deleted)
            .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
        });
      }
      if (Array.isArray(data.voiceRequests) && data.voiceRequests.length > 0) {
        setVoiceRequests((prev) => {
          const map = new Map<string, VoiceCallRequest>();
          prev.forEach((r) => map.set(r.id, r));
          data.voiceRequests!.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
        });
      }
      if (data.voicePolicy) setVoicePolicy(data.voicePolicy);
      if (typeof data.hostDndCalls === "boolean") setHostDndCalls(data.hostDndCalls);
      if (typeof data.isGeneralMuted === "boolean") setIsGeneralMuted(data.isGeneralMuted);
    });

    // 5. Voice Policy & DND updates
    ch.on("broadcast", { event: "voice_policy_update" }, ({ payload }) => {
      const data = payload as { voicePolicy?: VoiceRoomPolicy; hostDndCalls?: boolean };
      if (data.voicePolicy) {
        setVoicePolicy(data.voicePolicy);
        if (!isAdmin && data.voicePolicy === "open") {
          setMyMicGranted(true);
          syncMyPresence({ micGranted: true });
        } else if (!isAdmin && data.voicePolicy === "locked") {
          setMyMicGranted(false);
          setMyVoiceMuted(true);
          webrtcRef.current?.setMicEnabled(false);
          syncMyPresence({ micGranted: false, muted: true, speaking: false });
        }
      }
      if (typeof data.hostDndCalls === "boolean") {
        setHostDndCalls(data.hostDndCalls);
      }
    });

    // 6. Voice Call Permission Requests
    ch.on("broadcast", { event: "voice_request_upsert" }, ({ payload }) => {
      const req = payload as VoiceCallRequest;
      if (!req || req.event_id !== eventId) return;

      setVoiceRequests((prev) => {
        const exists = prev.find((r) => r.id === req.id);
        const next = exists
          ? prev.map((r) => (r.id === req.id ? req : r))
          : [req, ...prev];
        saveCachedVoiceRequests(eventId, next);
        return next;
      });

      if (isAdmin && req.status === "pending") {
        playAlertTone("call_ring");
        onIncomingCallNotify?.(req);
      }

      // If Captain's call request was just APPROVED by Admin -> establish direct WebRTC call!
      if (!isAdmin && req.registration_id === registrationId) {
        if (req.status === "approved") {
          playAlertTone("call_granted");
          setVoiceNotice("✅ Host approved your voice call! Connecting audio...");
          (async () => {
            const { listenOnly, error } = (await webrtcRef.current?.acquireMicrophone(false)) || {
              listenOnly: false,
            };
            if (error) setVoiceNotice(error);
            if (!listenOnly) webrtcRef.current?.setMicEnabled(true);
            setActiveDirectCall({
              requestId: req.id,
              remotePeerId: "HOST_ADMIN",
              remoteLabel: "👑 HOST / ADMIN",
              startedAt: Date.now(),
              muted: listenOnly,
            });
            await webrtcRef.current?.initiateConnection("direct", "HOST_ADMIN");
          })();
        } else if (req.status === "declined") {
          setVoiceNotice(req.host_note || "Host declined call request — please message in chat.");
        } else if (req.status === "ended") {
          webrtcRef.current?.closeScope("direct");
          setActiveDirectCall(null);
          setVoiceNotice("Private voice call ended.");
        }
      }

      if (isAdmin && req.status === "ended") {
        webrtcRef.current?.closeScope("direct");
        setActiveDirectCall(null);
      }
    });

    // 7. Admin Moderation Controls inside Discord Voice Room
    ch.on("broadcast", { event: "voice_control" }, ({ payload }) => {
      const ctrl = payload as {
        action: "grant_mic" | "revoke_mic" | "force_mute" | "kick_voice";
        targetPeerId: string;
      };
      if (!ctrl || ctrl.targetPeerId !== myPeerId) return;

      if (ctrl.action === "grant_mic") {
        playAlertTone("call_granted");
        setMyMicGranted(true);
        setMyHandRaised(false);
        setMyVoiceMuted(false);
        webrtcRef.current?.setMicEnabled(true);
        setVoiceNotice("🎤 Host granted you the mic! You can speak now.");
        syncMyPresence({ micGranted: true, handRaised: false, muted: false });
      } else if (ctrl.action === "revoke_mic" || ctrl.action === "force_mute") {
        setMyMicGranted(ctrl.action === "revoke_mic" ? false : myVoiceStateRef.current.micGranted);
        setMyVoiceMuted(true);
        webrtcRef.current?.setMicEnabled(false);
        setVoiceNotice("🔇 Host muted your microphone.");
        syncMyPresence({
          micGranted: ctrl.action === "revoke_mic" ? false : myVoiceStateRef.current.micGranted,
          muted: true,
          speaking: false,
        });
      } else if (ctrl.action === "kick_voice") {
        webrtcRef.current?.closeScope("stage");
        setInVoiceRoom(false);
        setMyVoiceMuted(true);
        setVoiceNotice("👢 You were disconnected from Voice Room by the Host.");
        syncMyPresence({ muted: true, speaking: false, handRaised: false }, false);
      }
    });

    // 8. WebRTC Signaling (Offer / Answer / ICE)
    ch.on("broadcast", { event: "voice_signal" }, ({ payload }) => {
      webrtcRef.current?.handleSignal(payload as VoiceSignalPayload).catch(() => {});
    });

    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        await syncMyPresence({}, false);
        ch.send({
          type: "broadcast",
          event: "history_sync_request",
          payload: { peerId: myPeerId },
        });
      }
    });

    return () => {
      cancelled = true;
      webrtcRef.current?.destroyAll();
      ch.unsubscribe();
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, myPeerId, hasVerifiedAccess]);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (activeTab === "general" || activeTab === "private") {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, activeTab, selectedPrivateSquadId]);

  // ── Photo Selection Handler ──
  const handleSelectPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setStatusFeedback("Please choose an image/screenshot from your gallery.");
      return;
    }
    setPendingPhotoFile(file);
    const reader = new FileReader();
    reader.onload = () => setPendingPhotoPreview(reader.result as string);
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  // ── Send Message (General or Private) ──
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (sendingMsg) return;

    const cleanText = draftText.trim();
    if (!cleanText && !pendingPhotoFile) return;

    if (activeTab === "general" && isGeneralMuted && !isAdmin) {
      setStatusFeedback("General chat is temporarily muted by Host. Use Private Host DM or Voice Stage.");
      return;
    }

    const channelType: LobbyChannelType = activeTab === "private" ? "private" : "general";
    const targetRegId =
      channelType === "private"
        ? isAdmin
          ? selectedPrivateSquadId
          : registrationId || ""
        : null;

    if (channelType === "private" && !targetRegId) {
      setStatusFeedback("Select a verified squad thread first.");
      return;
    }

    setSendingMsg(true);
    setStatusFeedback(null);

    try {
      let uploadedImageUrl: string | null = null;
      if (pendingPhotoFile) {
        uploadedImageUrl = await uploadChatPhoto(eventId, pendingPhotoFile);
      }

      const newMsg: LobbyMessage = {
        id: createUuid(),
        event_id: eventId,
        channel_type: channelType,
        target_reg_id: targetRegId,
        sender_role: isAdmin ? "admin" : "captain",
        sender_reg_id: isAdmin ? null : registrationId || null,
        sender_name: myDisplayName,
        sender_slot: isAdmin ? null : slotNumber,
        message: cleanText || (uploadedImageUrl ? "📸 Shared a screenshot proof" : ""),
        image_url: uploadedImageUrl,
        issue_tag: selectedIssueTag || (isAdmin && channelType === "general" ? "announcement" : null),
        is_pinned: false,
        is_deleted: false,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => {
        const next = [...prev, newMsg];
        saveCachedMessages(eventId, next);
        return next;
      });

      setDraftText("");
      setSelectedIssueTag(null);
      setPendingPhotoFile(null);
      setPendingPhotoPreview(null);

      await channelRef.current?.send({
        type: "broadcast",
        event: "chat_message",
        payload: newMsg,
      });

      await persistLobbyMessage(newMsg);
    } catch {
      setStatusFeedback("Failed to send message. Please check your internet and retry.");
    } finally {
      setSendingMsg(false);
    }
  };

  // ── Quick Report Helpers for Slot Holders ──
  const handleQuickTag = (tag: IssueTag) => {
    setSelectedIssueTag(tag);
    const slotText = slotNumber ? `Slot #${slotNumber}` : "my assigned slot";
    if (tag === "intruder" && !draftText) {
      setDraftText(`🚨 INTRUDER ALERT: Another player is sitting in ${slotText}! Please check & kick them.`);
    } else if (tag === "hacker" && !draftText) {
      setDraftText(`⚠️ Suspected teaming/cheating in lobby — sharing screenshot from ${slotText}.`);
    } else if (tag === "slot_shift" && !draftText) {
      setDraftText(`🔄 Requesting host assistance regarding ${slotText} / match timing.`);
    }
  };

  // ── Moderation Actions (Admin Only) ──
  const handleModerate = async (
    action: "pin" | "unpin" | "delete" | "mute_general" | "unmute_general",
    messageId?: string
  ) => {
    if (!isAdmin) return;
    if (action === "mute_general") setIsGeneralMuted(true);
    else if (action === "unmute_general") setIsGeneralMuted(false);
    else if (messageId) {
      setMessages((prev) => {
        const next = prev
          .map((m) => {
            if (m.id !== messageId) return m;
            if (action === "pin") return { ...m, is_pinned: true };
            if (action === "unpin") return { ...m, is_pinned: false };
            if (action === "delete") return { ...m, is_deleted: true };
            return m;
          })
          .filter((m) => !m.is_deleted);
        saveCachedMessages(eventId, next);
        return next;
      });
      await updateMessagePinOrDelete(eventId, messageId, {
        is_pinned: action === "pin" ? true : action === "unpin" ? false : undefined,
        is_deleted: action === "delete" ? true : undefined,
      });
    }

    await channelRef.current?.send({
      type: "broadcast",
      event: "chat_moderate",
      payload: { action, messageId },
    });
  };

  // ── Discord-Style Voice Room Actions ──
  const handleJoinVoiceRoom = async () => {
    setVoiceNotice(null);
    const canSpeakImmediately = isAdmin || voicePolicy === "open";
    const startMuted = !canSpeakImmediately;

    const res = await webrtcRef.current?.acquireMicrophone(startMuted);
    const listenOnly = Boolean(res?.listenOnly);
    if (res?.error) setVoiceNotice(res.error);

    setMyListenOnly(listenOnly);
    setMyMicGranted(canSpeakImmediately && !listenOnly);
    setMyVoiceMuted(startMuted || listenOnly);
    setInVoiceRoom(true);
    inVoiceRoomRef.current = true;
    playAlertTone("join");

    await syncMyPresence(
      {
        muted: startMuted || listenOnly,
        micGranted: canSpeakImmediately && !listenOnly,
        handRaised: false,
        listenOnly,
      },
      true
    );

    // Initiate WebRTC connections with existing peers where our ID sorts first
    Object.keys(voicePeers).forEach((remoteId) => {
      if (remoteId !== myPeerId && myPeerId < remoteId) {
        webrtcRef.current?.initiateConnection("stage", remoteId).catch(() => {});
      }
    });
  };

  const handleLeaveVoiceRoom = async () => {
    webrtcRef.current?.closeScope("stage");
    setInVoiceRoom(false);
    inVoiceRoomRef.current = false;
    setMyVoiceMuted(true);
    setMyHandRaised(false);
    await syncMyPresence({ muted: true, handRaised: false, speaking: false }, false);
  };

  const handleToggleMic = async () => {
    if (myListenOnly) {
      setVoiceNotice("Microphone permission was not granted by browser. Allow mic access in browser site settings.");
      return;
    }
    if (!isAdmin && voicePolicy === "locked") {
      setVoiceNotice("🔒 Voice room is currently set to Host Announcements Only.");
      return;
    }
    if (!isAdmin && voicePolicy === "stage" && !myMicGranted) {
      setVoiceNotice("✋ Stage Mode is active — tap 'Raise Hand' so Host can grant your mic.");
      return;
    }
    const nextMuted = !myVoiceMuted;
    setMyVoiceMuted(nextMuted);
    webrtcRef.current?.setMicEnabled(!nextMuted);
    await syncMyPresence({ muted: nextMuted, speaking: false });
  };

  const handleToggleRaiseHand = async () => {
    const nextHand = !myHandRaised;
    setMyHandRaised(nextHand);
    await syncMyPresence({ handRaised: nextHand });
  };

  const handleToggleDeafen = () => {
    const next = !myDeafened;
    setMyDeafened(next);
    webrtcRef.current?.setDeafened(next);
  };

  const handleAdminVoiceControl = async (
    action: "grant_mic" | "revoke_mic" | "force_mute" | "kick_voice",
    targetPeerId: string
  ) => {
    if (!isAdmin) return;
    await channelRef.current?.send({
      type: "broadcast",
      event: "voice_control",
      payload: { action, targetPeerId },
    });
  };

  const handleUpdateVoicePolicy = async (policy: VoiceRoomPolicy) => {
    if (!isAdmin) return;
    setVoicePolicy(policy);
    await channelRef.current?.send({
      type: "broadcast",
      event: "voice_policy_update",
      payload: { voicePolicy: policy, hostDndCalls },
    });
  };

  const handleToggleDnd = async () => {
    if (!isAdmin) return;
    const next = !hostDndCalls;
    setHostDndCalls(next);
    await channelRef.current?.send({
      type: "broadcast",
      event: "voice_policy_update",
      payload: { voicePolicy, hostDndCalls: next },
    });
  };

  // ── Permission-Gated 1-on-1 Voice Call Request Flow ──
  const myPendingCallReq = useMemo(
    () =>
      !isAdmin
        ? voiceRequests.find(
            (r) => r.registration_id === registrationId && r.status === "pending"
          )
        : undefined,
    [isAdmin, registrationId, voiceRequests]
  );

  const handleRequestHostCall = async () => {
    if (isAdmin || !registrationId) return;
    if (hostDndCalls) {
      setVoiceNotice("🔕 Host has temporarily paused private call requests. Use Discord Voice Stage or Chat.");
      return;
    }
    if (myPendingCallReq) {
      setVoiceNotice("⏳ Your call request is already waiting for Host permission.");
      return;
    }

    const req: VoiceCallRequest = {
      id: createUuid(),
      event_id: eventId,
      registration_id: registrationId,
      team_name: teamName,
      slot_number: slotNumber,
      reason: callReasonInput.trim() || "Need urgent slot assistance",
      status: "pending",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    setVoiceRequests((prev) => {
      const next = [req, ...prev];
      saveCachedVoiceRequests(eventId, next);
      return next;
    });
    setVoiceNotice("🔔 Voice call request sent! Waiting for Host to grant permission...");

    await channelRef.current?.send({
      type: "broadcast",
      event: "voice_request_upsert",
      payload: req,
    });
    // Also notify global Admin Dashboard alert channel so Host sees it on any tab
    try {
      const globalAlertCh = supabase.channel("admin-voice-alerts");
      globalAlertCh.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          globalAlertCh
            .send({
              type: "broadcast",
              event: "incoming_call_request",
              payload: { ...req, event_title: eventTitle },
            })
            .finally(() => {
              setTimeout(() => globalAlertCh.unsubscribe(), 1000);
            });
        }
      });
    } catch {}
    await persistVoiceRequest(req);
  };

  const handleRespondToCallRequest = async (
    req: VoiceCallRequest,
    decision: "approved" | "declined" | "ended",
    hostNote?: string
  ) => {
    const updated: VoiceCallRequest = {
      ...req,
      status: decision,
      host_note: hostNote ?? req.host_note ?? null,
      updated_at: new Date().toISOString(),
    };

    setVoiceRequests((prev) => {
      const next = prev.map((r) => (r.id === req.id ? updated : r));
      saveCachedVoiceRequests(eventId, next);
      return next;
    });

    await channelRef.current?.send({
      type: "broadcast",
      event: "voice_request_upsert",
      payload: updated,
    });
    await persistVoiceRequest(updated);

    if (decision === "approved" && isAdmin) {
      const res = await webrtcRef.current?.acquireMicrophone(false);
      if (res?.error) setVoiceNotice(res.error);
      if (!res?.listenOnly) webrtcRef.current?.setMicEnabled(true);
      setActiveDirectCall({
        requestId: req.id,
        remotePeerId: req.registration_id,
        remoteLabel: `${req.team_name}${req.slot_number ? ` (Slot #${req.slot_number})` : ""}`,
        startedAt: Date.now(),
        muted: Boolean(res?.listenOnly),
      });
    } else if (decision === "ended") {
      webrtcRef.current?.closeScope("direct");
      setActiveDirectCall(null);
    }
  };

  const handleEndDirectCall = async () => {
    if (!activeDirectCall) return;
    const req = voiceRequests.find((r) => r.id === activeDirectCall.requestId);
    webrtcRef.current?.closeScope("direct");
    setActiveDirectCall(null);
    if (req) {
      await handleRespondToCallRequest(req, "ended", "Call finished");
    }
  };

  // Filtered messages for active tab
  const visibleMessages = useMemo(() => {
    if (activeTab === "general") {
      return messages.filter((m) => m.channel_type === "general");
    }
    if (activeTab === "private") {
      const threadId = isAdmin ? selectedPrivateSquadId : registrationId;
      return messages.filter(
        (m) => m.channel_type === "private" && m.target_reg_id === threadId
      );
    }
    return [];
  }, [activeTab, isAdmin, messages, registrationId, selectedPrivateSquadId]);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.channel_type === "general" && m.is_pinned),
    [messages]
  );

  // Merge known squads from verifiedSquads + any private message senders for Admin Inbox
  const adminPrivateThreads = useMemo(() => {
    const map = new Map<string, VerifiedSquadSummary>();
    verifiedSquads.forEach((sq) => map.set(sq.registration_id, sq));
    messages
      .filter((m) => m.channel_type === "private" && m.target_reg_id)
      .forEach((m) => {
        if (!map.has(m.target_reg_id!)) {
          map.set(m.target_reg_id!, {
            registration_id: m.target_reg_id!,
            team_name: m.sender_role === "captain" ? m.sender_name : "Registered Squad",
            slot_number: m.sender_slot,
          });
        }
      });
    return Array.from(map.values()).sort(
      (a, b) => (a.slot_number || 99) - (b.slot_number || 99)
    );
  }, [messages, verifiedSquads]);

  const sortedPeers = useMemo(() => sortVoicePeers(Object.values(voicePeers)), [voicePeers]);
  const pendingCalls = useMemo(
    () => voiceRequests.filter((r) => r.status === "pending"),
    [voiceRequests]
  );

  // ── Access Gate Screen for Unverified Users ──
  if (!hasVerifiedAccess) {
    return (
      <div className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-6 text-center space-y-3 shadow-sm">
        <span className="text-4xl block">🔒</span>
        <h3 className="font-black text-slate-900 text-base">
          Verified Slot Holders Only
        </h3>
        <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
          Match Lobby Chat, Private Host DM, Gallery Screenshot Proof, and Discord Voice Room unlock exclusively for verified squads who own a slot in <strong>{eventTitle}</strong>.
        </p>
      </div>
    );
  }

  const containerClasses = embedded
    ? "bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm flex flex-col h-[78vh] min-h-[540px] max-h-[820px]"
    : "fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 animate-in fade-in duration-150";

  const panelClasses = embedded
    ? "flex flex-col flex-1 min-h-0 bg-white text-slate-900"
    : "bg-white text-slate-900 w-full sm:max-w-3xl h-[100dvh] sm:h-[88vh] sm:rounded-3xl overflow-hidden flex flex-col shadow-2xl border border-slate-200";

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const innerContent = (
    <div className={panelClasses}>
      {/* ── Top Dark Esports Header ── */}
      <div className="bg-[#0A1128] text-white px-4 py-3 sm:px-5 sm:py-3.5 border-b border-white/10 shrink-0 safe-top">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 rounded-md bg-[#FFB800] text-slate-950 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider shrink-0">
                {isAdmin ? "👑 HOST CONSOLE" : slotNumber ? `🎯 SLOT #${slotNumber}` : "✓ VERIFIED"}
              </span>
              <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live Match Comms
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-black text-white truncate mt-1">
              {eventTitle}
            </h3>
            <p className="text-[11px] text-slate-400 truncate">
              {isAdmin
                ? `Managing Lobby Chat & Voice • ${verifiedSquads.length} verified teams`
                : `Logged in as ${teamName} • Private to slot buyers of this match`}
            </p>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="h-10 w-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center font-bold text-sm transition-colors cursor-pointer shrink-0"
              aria-label="Close Lobby Comms"
            >
              ✕
            </button>
          )}
        </div>

        {/* ── 3-Mode Navigation Switcher ── */}
        <div className="grid grid-cols-3 gap-1.5 mt-3 bg-white/10 p-1 rounded-2xl">
          <button
            type="button"
            onClick={() => setActiveTab("general")}
            className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-black transition-all flex items-center justify-center gap-1 cursor-pointer relative ${
              activeTab === "general"
                ? "bg-[#FFB800] text-slate-950 shadow-sm"
                : "text-slate-200 hover:bg-white/10"
            }`}
          >
            <span>🌐</span>
            <span className="truncate">General Chat</span>
            {unreadGeneral > 0 && activeTab !== "general" && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-black">
                {unreadGeneral}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("private")}
            className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-black transition-all flex items-center justify-center gap-1 cursor-pointer relative ${
              activeTab === "private"
                ? "bg-[#FFB800] text-slate-950 shadow-sm"
                : "text-slate-200 hover:bg-white/10"
            }`}
          >
            <span>🔒</span>
            <span className="truncate">{isAdmin ? "Private DMs" : "Host DM"}</span>
            {Object.values(unreadPrivateMap).reduce((a, b) => a + b, 0) > 0 &&
              activeTab !== "private" && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-black">
                  {Object.values(unreadPrivateMap).reduce((a, b) => a + b, 0)}
                </span>
              )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("voice")}
            className={`py-2 px-2 rounded-xl text-[11px] sm:text-xs font-black transition-all flex items-center justify-center gap-1 cursor-pointer relative ${
              activeTab === "voice"
                ? "bg-emerald-400 text-slate-950 shadow-sm"
                : "text-slate-200 hover:bg-white/10"
            }`}
          >
            <span>🎙️</span>
            <span className="truncate">Voice ({sortedPeers.length})</span>
            {pendingCalls.length > 0 && isAdmin && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-black animate-pulse">
                {pendingCalls.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ── Active 1-on-1 Call Bar (Pinned Live Whenever Talking Privately) ── */}
      {activeDirectCall && (
        <div className="bg-emerald-600 text-white px-4 py-2.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-3 h-3 rounded-full bg-white animate-ping shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-black truncate">
                📞 Live Private Call · {activeDirectCall.remoteLabel}
              </p>
              <p className="text-[10px] font-mono text-emerald-100">
                Connected • {formatTimer(callElapsedSec)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextMuted = !activeDirectCall.muted;
                webrtcRef.current?.setMicEnabled(!nextMuted);
                setActiveDirectCall({ ...activeDirectCall, muted: nextMuted });
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer ${
                activeDirectCall.muted
                  ? "bg-amber-400 text-slate-950"
                  : "bg-white/20 text-white"
              }`}
            >
              {activeDirectCall.muted ? "🔇 Unmute" : "🎤 Mute"}
            </button>
            <button
              type="button"
              onClick={handleEndDirectCall}
              className="px-3 py-1.5 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white border border-rose-400 cursor-pointer"
            >
              📵 End
            </button>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* CHAT BODY (GENERAL & PRIVATE DM)                                       */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {(activeTab === "general" || activeTab === "private") && (
        <div className="flex-1 flex flex-col md:flex-row min-h-0 bg-[#F4F6FB]">
          {/* Admin Private DM Squad Picker */}
          {activeTab === "private" && isAdmin && (
            <div className="md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 p-2.5 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto no-scrollbar shrink-0">
              <p className="hidden md:block text-[10px] font-black uppercase tracking-wider text-slate-400 px-2 pb-1">
                Verified Lobby Squads ({adminPrivateThreads.length})
              </p>
              {adminPrivateThreads.length === 0 ? (
                <p className="text-xs text-slate-400 p-2">
                  No verified squads in this lobby yet.
                </p>
              ) : (
                adminPrivateThreads.map((sq) => {
                  const isSel = selectedPrivateSquadId === sq.registration_id;
                  const unread = unreadPrivateMap[sq.registration_id] || 0;
                  return (
                    <button
                      key={sq.registration_id}
                      type="button"
                      onClick={() => {
                        setSelectedPrivateSquadId(sq.registration_id);
                        setUnreadPrivateMap((prev) => ({ ...prev, [sq.registration_id]: 0 }));
                      }}
                      className={`px-3 py-2 rounded-xl text-left text-xs font-bold transition-all flex items-center justify-between gap-2 shrink-0 cursor-pointer ${
                        isSel
                          ? "bg-[#0A1128] text-white shadow-xs"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="block truncate font-black">{sq.team_name}</span>
                        <span className="text-[10px] opacity-75 font-mono">
                          {sq.slot_number ? `Slot #${sq.slot_number}` : "Verified"}
                        </span>
                      </div>
                      {unread > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                          {unread}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* Chat Feed + Composer Column */}
          <div className="flex-1 flex flex-col min-h-0">
            {/* Sub-header Notice Bar */}
            {activeTab === "general" ? (
              <div className="bg-white border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-2 flex-wrap shrink-0">
                <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <span>👥</span>
                  <span>
                    {isGeneralMuted
                      ? "🔒 Host Announcements Only (General Chat Muted)"
                      : "All verified slot holders + Host can talk & send screenshots here"}
                  </span>
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      handleModerate(isGeneralMuted ? "unmute_general" : "mute_general")
                    }
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black border cursor-pointer ${
                      isGeneralMuted
                        ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                        : "bg-rose-50 border-rose-300 text-rose-800"
                    }`}
                  >
                    {isGeneralMuted ? "🔊 Unmute Lobby Chat" : "🔇 Mute Lobby Chat"}
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-indigo-50 border-b border-indigo-200 px-4 py-2 flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] font-bold text-indigo-950 flex items-center gap-1.5">
                  <span>🔐</span>
                  <span>
                    {isAdmin
                      ? `Private 1-on-1 Thread with ${
                          adminPrivateThreads.find(
                            (t) => t.registration_id === selectedPrivateSquadId
                          )?.team_name || "Squad"
                        }`
                      : "Private Encrypted-Scope Chat directly with Host / Admin (Other teams cannot see this)"}
                  </span>
                </span>
              </div>
            )}

            {/* Pinned Notices in General Chat */}
            {activeTab === "general" && pinnedMessages.length > 0 && (
              <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 space-y-1 shrink-0">
                {pinnedMessages.slice(-2).map((pm) => (
                  <div
                    key={pm.id}
                    className="flex items-center justify-between gap-2 text-xs text-amber-950"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="shrink-0">📌</span>
                      <span className="font-bold truncate">{pm.message}</span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleModerate("unpin", pm.id)}
                        className="text-[10px] font-black text-amber-800 hover:underline shrink-0 cursor-pointer"
                      >
                        Unpin
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Messages Scroll Feed */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
              {loadingMsgs ? (
                <div className="text-center py-12 text-xs font-bold text-slate-400">
                  Loading match messages…
                </div>
              ) : visibleMessages.length === 0 ? (
                <div className="text-center py-12 px-4 space-y-2">
                  <span className="text-4xl block">💬</span>
                  <p className="text-sm font-black text-slate-800">
                    {activeTab === "general"
                      ? "No messages in this lobby yet"
                      : "Start a Private Conversation with Host"}
                  </p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                    {activeTab === "general"
                      ? "Report slot intruders, share custom room screenshots from your gallery, or ask match timing queries."
                      : "Send private slot issues, payment queries, or room screenshots directly to the Host."}
                  </p>
                </div>
              ) : (
                visibleMessages.map((msg) => {
                  const isMine = isAdmin
                    ? msg.sender_role === "admin"
                    : msg.sender_reg_id === registrationId;
                  const tagInfo = msg.issue_tag ? ISSUE_TAG_META[msg.issue_tag] : null;

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
                    >
                      <div
                        className={`max-w-[88%] sm:max-w-[78%] rounded-2xl p-3 shadow-xs border space-y-1.5 ${
                          msg.sender_role === "admin"
                            ? "bg-[#0A1128] text-white border-amber-400/50"
                            : isMine
                            ? "bg-indigo-600 text-white border-indigo-500"
                            : "bg-white text-slate-900 border-slate-200"
                        }`}
                      >
                        {/* Sender Header */}
                        <div className="flex items-center justify-between gap-2 flex-wrap text-[10px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`font-black px-1.5 py-0.5 rounded ${
                                msg.sender_role === "admin"
                                  ? "bg-[#FFB800] text-slate-950"
                                  : isMine
                                  ? "bg-white/20 text-white"
                                  : "bg-slate-100 text-slate-800"
                              }`}
                            >
                              {msg.sender_role === "admin"
                                ? "👑 HOST"
                                : msg.sender_slot
                                ? `Slot #${msg.sender_slot} · ${msg.sender_name}`
                                : msg.sender_name}
                            </span>

                            {tagInfo && (
                              <span
                                className={`px-1.5 py-0.5 rounded border font-black text-[9px] ${tagInfo.colorClass}`}
                              >
                                {tagInfo.badge}
                              </span>
                            )}
                          </div>
                          <span className="opacity-65 font-mono">
                            {formatChatTime(msg.created_at)}
                          </span>
                        </div>

                        {/* Photo Attachment */}
                        {msg.image_url && (
                          <button
                            type="button"
                            onClick={() => setLightboxImage(msg.image_url!)}
                            className="block rounded-xl overflow-hidden border border-black/15 cursor-zoom-in w-full max-w-[260px]"
                          >
                            <img
                              src={msg.image_url}
                              alt="Uploaded match proof"
                              className="w-full max-h-56 object-cover bg-slate-900"
                            />
                          </button>
                        )}

                        {/* Text Body */}
                        {msg.message && (
                          <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words">
                            {msg.message}
                          </p>
                        )}

                        {/* Admin Inline Moderation Actions */}
                        {isAdmin && (
                          <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/10 text-[10px] font-bold">
                            {activeTab === "general" && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleModerate(msg.is_pinned ? "unpin" : "pin", msg.id)
                                }
                                className="opacity-80 hover:opacity-100 underline cursor-pointer"
                              >
                                {msg.is_pinned ? "Unpin" : "📌 Pin"}
                              </button>
                            )}
                            {msg.sender_role === "captain" && msg.sender_reg_id && activeTab === "general" && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPrivateSquadId(msg.sender_reg_id!);
                                  setActiveTab("private");
                                }}
                                className="text-amber-600 hover:underline cursor-pointer"
                              >
                                📩 Reply Privately
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleModerate("delete", msg.id)}
                              className="text-rose-400 hover:text-rose-300 underline cursor-pointer"
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Quick Tag Chips (Captains & Admin) */}
            <div className="bg-white border-t border-slate-200 px-3 pt-2 pb-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              {!isAdmin ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleQuickTag("intruder")}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-black border whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedIssueTag === "intruder"
                        ? "bg-rose-600 text-white border-rose-700"
                        : "bg-rose-50 text-rose-800 border-rose-200"
                    }`}
                  >
                    🚨 Intruder in My Slot
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickTag("hacker")}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-black border whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedIssueTag === "hacker"
                        ? "bg-amber-500 text-slate-950 border-amber-600"
                        : "bg-amber-50 text-amber-900 border-amber-200"
                    }`}
                  >
                    ⚠️ Teaming / Hacker
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickTag("slot_shift")}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-black border whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedIssueTag === "slot_shift"
                        ? "bg-blue-600 text-white border-blue-700"
                        : "bg-blue-50 text-blue-800 border-blue-200"
                    }`}
                  >
                    🔄 Slot Help
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftText("👢 Checking room now — kicking unauthorized slot intruders immediately!")
                    }
                    className="px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    ⚡ &quot;Kicking Intruder Now&quot;
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftText("⏰ Match starts in 3 minutes! Join your exact allotted slot only.")
                    }
                    className="px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-50 text-amber-900 border border-amber-200 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    ⚡ &quot;Starting in 3 Mins&quot;
                  </button>
                </>
              )}
            </div>

            {/* Pending Gallery Photo Preview Chip */}
            {pendingPhotoPreview && (
              <div className="bg-indigo-50 border-t border-indigo-200 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <img
                    src={pendingPhotoPreview}
                    alt="Ready to send"
                    className="w-11 h-11 rounded-lg object-cover border border-indigo-300"
                  />
                  <div>
                    <p className="text-xs font-black text-indigo-950">Photo Attached</p>
                    <p className="text-[10px] text-indigo-700">Ready to upload &amp; send</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPendingPhotoFile(null);
                    setPendingPhotoPreview(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-xs font-bold text-rose-600 cursor-pointer"
                >
                  Remove
                </button>
              </div>
            )}

            {statusFeedback && (
              <div className="bg-amber-50 border-t border-amber-200 px-3 py-1.5 text-[11px] font-bold text-amber-900 shrink-0">
                {statusFeedback}
              </div>
            )}

            {/* Composer Input Bar */}
            <form
              onSubmit={handleSendMessage}
              className="bg-white border-t border-slate-200 p-2.5 sm:p-3 flex items-center gap-2 shrink-0 safe-bottom"
            >
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                onChange={handleSelectPhoto}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="h-11 px-3 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-black text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
                title="Upload screenshot or photo from gallery"
              >
                <span className="text-base">🖼️</span>
                <span className="hidden sm:inline">Photo</span>
              </button>

              <input
                type="text"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                disabled={activeTab === "general" && isGeneralMuted && !isAdmin}
                placeholder={
                  activeTab === "general" && isGeneralMuted && !isAdmin
                    ? "General chat muted by Host — use Private DM"
                    : activeTab === "private"
                    ? "Send private message or screenshot…"
                    : "Message lobby or report slot issue…"
                }
                className="flex-1 min-w-0 h-11 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:border-indigo-600 px-3.5 text-sm font-medium text-slate-900 outline-none"
              />

              <button
                type="submit"
                disabled={sendingMsg || (!draftText.trim() && !pendingPhotoFile)}
                className="h-11 px-4 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] disabled:opacity-40 text-slate-950 font-black text-xs sm:text-sm shrink-0 cursor-pointer shadow-xs"
              >
                {sendingMsg ? "⏳" : "Send ➤"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* VOICE TAB: DISCORD-STYLE VOICE CHANNEL + PERMISSION-GATED HOST CALL   */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {activeTab === "voice" && (
        <div className="flex-1 overflow-y-auto bg-[#0F172A] text-white p-3.5 sm:p-5 space-y-5 safe-bottom">
          {voiceNotice && (
            <div className="rounded-2xl border border-amber-400/50 bg-amber-500/15 px-4 py-2.5 text-xs font-bold text-amber-200 flex items-center justify-between gap-2">
              <span>{voiceNotice}</span>
              <button
                type="button"
                onClick={() => setVoiceNotice(null)}
                className="text-amber-300 hover:text-white font-black cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* ── SECTION A: DISCORD-STYLE LOBBY VOICE CHANNEL ── */}
          <div className="rounded-3xl border border-slate-700/80 bg-[#1E293B]/90 p-4 sm:p-5 space-y-4 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-lg">🔊</span>
                  <h4 className="font-black text-sm sm:text-base text-white">
                    Lobby Voice Lounge (Discord-Style)
                  </h4>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    {sortedPeers.length} Connected
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {voicePolicy === "stage"
                    ? "✋ Stage Mode: Players listen & raise hand to tell Host who to kick."
                    : voicePolicy === "open"
                    ? "🎙️ Open Mic Mode: All verified teams can speak freely."
                    : "🔒 Locked Mode: Host Voice Announcements Only."}
                </p>
              </div>

              {!inVoiceRoom ? (
                <button
                  type="button"
                  onClick={handleJoinVoiceRoom}
                  className="px-4 py-3 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/20 transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <span>🎧</span>
                  <span>Join Voice Channel</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleLeaveVoiceRoom}
                  className="px-4 py-3 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-500 text-white shadow-sm cursor-pointer flex items-center gap-1.5"
                >
                  <span>📵</span>
                  <span>Disconnect Voice</span>
                </button>
              )}
            </div>

            {/* Admin Voice Policy Controls */}
            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2 bg-slate-900/70 p-2.5 rounded-2xl border border-slate-700">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 px-1">
                  Room Policy:
                </span>
                {(
                  [
                    { id: "stage", label: "✋ Stage (Approve Mics)" },
                    { id: "open", label: "🎙️ Open Mic (All)" },
                    { id: "locked", label: "🔒 Host Only" },
                  ] as const
                ).map((pol) => (
                  <button
                    key={pol.id}
                    type="button"
                    onClick={() => handleUpdateVoicePolicy(pol.id)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-black cursor-pointer transition-all ${
                      voicePolicy === pol.id
                        ? "bg-[#FFB800] text-slate-950"
                        : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    {pol.label}
                  </button>
                ))}
              </div>
            )}

            {/* Discord Participant Avatars Grid */}
            {sortedPeers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/50 py-8 text-center space-y-1.5">
                <span className="text-3xl block">🎙️</span>
                <p className="text-xs font-bold text-slate-300">Voice Lounge is Empty</p>
                <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                  Tap &quot;Join Voice Channel&quot; to connect live with verified squads and Host.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {sortedPeers.map((peer) => {
                  const isMe = peer.peerId === myPeerId;
                  const initials = peer.teamName.slice(0, 2).toUpperCase();
                  return (
                    <div
                      key={peer.peerId}
                      className={`rounded-2xl p-3 border transition-all flex flex-col items-center text-center gap-2 ${
                        peer.isSpeaking
                          ? "bg-emerald-500/15 border-emerald-400 ring-2 ring-emerald-400/50"
                          : "bg-slate-900/80 border-slate-700"
                      }`}
                    >
                      <div className="relative">
                        <div
                          className={`w-12 h-12 rounded-full flex items-center justify-center font-black text-sm border-2 ${
                            peer.role === "admin"
                              ? "bg-[#FFB800] text-slate-950 border-amber-300"
                              : peer.isSpeaking
                              ? "bg-emerald-600 text-white border-emerald-300"
                              : "bg-indigo-600 text-white border-slate-600"
                          }`}
                        >
                          {peer.role === "admin" ? "👑" : initials}
                        </div>
                        <span className="absolute -bottom-1 -right-1 text-xs bg-slate-950 rounded-full px-1 border border-slate-700">
                          {peer.listenOnly
                            ? "👂"
                            : peer.isMuted
                            ? "🔇"
                            : "🎤"}
                        </span>
                      </div>

                      <div className="min-w-0 w-full">
                        <p className="text-xs font-black text-white truncate">
                          {peer.teamName} {isMe ? "(You)" : ""}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400">
                          {peer.role === "admin"
                            ? "Host / Moderator"
                            : peer.slotNumber
                            ? `Slot #${peer.slotNumber}`
                            : "Verified"}
                        </p>
                      </div>

                      {peer.handRaised && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-slate-950 animate-bounce">
                          ✋ Wants to Speak
                        </span>
                      )}

                      {/* Admin Per-Peer Moderation Controls */}
                      {isAdmin && peer.role !== "admin" && (
                        <div className="flex flex-wrap justify-center gap-1 pt-1 w-full border-t border-slate-800">
                          {voicePolicy === "stage" && (
                            <button
                              type="button"
                              onClick={() =>
                                handleAdminVoiceControl(
                                  peer.hasMicPermission ? "revoke_mic" : "grant_mic",
                                  peer.peerId
                                )
                              }
                              className={`px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                                peer.hasMicPermission
                                  ? "bg-slate-700 text-slate-200"
                                  : "bg-emerald-500 text-slate-950"
                              }`}
                            >
                              {peer.hasMicPermission ? "Revoke Mic" : "🎤 Grant Mic"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleAdminVoiceControl("force_mute", peer.peerId)}
                            className="px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-500/20 text-amber-300 cursor-pointer"
                            title="Mute user"
                          >
                            🔇
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdminVoiceControl("kick_voice", peer.peerId)}
                            className="px-2 py-1 rounded-lg text-[10px] font-bold bg-rose-500/20 text-rose-300 cursor-pointer"
                            title="Kick from voice channel"
                          >
                            👢
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Ergonomic Bottom Mic / Hand / Deafen Dock when Connected */}
            {inVoiceRoom && (
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-700">
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className={`py-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                    !myVoiceMuted
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-slate-800 text-slate-200 border border-slate-600"
                  }`}
                >
                  <span>{myVoiceMuted ? "🔇" : "🎤"}</span>
                  <span>{myVoiceMuted ? "Unmute Mic" : "Mic Live"}</span>
                </button>

                {!isAdmin && voicePolicy === "stage" ? (
                  <button
                    type="button"
                    onClick={handleToggleRaiseHand}
                    className={`py-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      myHandRaised
                        ? "bg-[#FFB800] text-slate-950"
                        : "bg-slate-800 text-slate-200 border border-slate-600"
                    }`}
                  >
                    <span>✋</span>
                    <span>{myHandRaised ? "Lower Hand" : "Raise Hand"}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleToggleDeafen}
                    className={`py-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      myDeafened
                        ? "bg-rose-600 text-white"
                        : "bg-slate-800 text-slate-200 border border-slate-600"
                    }`}
                  >
                    <span>{myDeafened ? "🔇" : "🔊"}</span>
                    <span>{myDeafened ? "Undeafen" : "Audio On"}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleLeaveVoiceRoom}
                  className="py-3 rounded-xl text-xs font-black bg-rose-600/20 text-rose-300 border border-rose-500/40 hover:bg-rose-600 hover:text-white cursor-pointer"
                >
                  📵 Leave
                </button>
              </div>
            )}
          </div>

          {/* ── SECTION B: PERMISSION-GATED 1-ON-1 PRIVATE HOST VOICE CALL ── */}
          <div className="rounded-3xl border border-indigo-500/40 bg-indigo-950/40 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-black text-sm sm:text-base text-white flex items-center gap-2">
                  <span>📞</span>
                  <span>Private Voice Call with Host (Permission-Gated)</span>
                </h4>
                <p className="text-[11px] text-indigo-200/80 mt-0.5">
                  {isAdmin
                    ? "Captains must request your permission before calling — zero spam ringing!"
                    : "Request a private 1-on-1 audio call. Audio connects only when Host accepts."}
                </p>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={handleToggleDnd}
                  className={`px-3 py-2 rounded-xl text-xs font-black border cursor-pointer ${
                    hostDndCalls
                      ? "bg-rose-600 text-white border-rose-400"
                      : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                  }`}
                >
                  {hostDndCalls ? "🔕 Call Requests Paused (DND)" : "🔔 Accepting Call Requests"}
                </button>
              )}
            </div>

            {!isAdmin ? (
              <div className="space-y-3">
                {hostDndCalls ? (
                  <div className="rounded-2xl bg-rose-500/15 border border-rose-400/40 p-3.5 text-xs text-rose-200 font-bold">
                    🔕 Host has paused 1-on-1 call requests right now while managing matches. Please use Chat or join the Discord Voice Lounge above!
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-indigo-200 block">
                        Why do you need a call with Host?
                      </label>
                      <input
                        type="text"
                        value={callReasonInput}
                        onChange={(e) => setCallReasonInput(e.target.value)}
                        placeholder="e.g. Someone is sitting in my Slot #7..."
                        className="w-full rounded-xl bg-slate-900 border border-indigo-400/40 px-3.5 py-2.5 text-sm text-white placeholder-slate-400 outline-none focus:border-[#FFB800]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleRequestHostCall}
                      disabled={Boolean(myPendingCallReq) || Boolean(activeDirectCall)}
                      className="w-full py-3.5 rounded-xl text-xs sm:text-sm font-black bg-[#FFB800] hover:bg-[#F59E0B] disabled:opacity-50 text-slate-950 transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg"
                    >
                      <span>📞</span>
                      <span>
                        {activeDirectCall
                          ? "Call Connected Live"
                          : myPendingCallReq
                          ? "⏳ Waiting for Host Permission…"
                          : "Request Voice Call Permission from Host"}
                      </span>
                    </button>
                  </>
                )}
              </div>
            ) : (
              /* Admin Permission Queue */
              <div className="space-y-2.5">
                {pendingCalls.length === 0 ? (
                  <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-4 text-center text-xs text-slate-400">
                    No pending voice call permission requests right now.
                  </div>
                ) : (
                  pendingCalls.map((req) => (
                    <div
                      key={req.id}
                      className="rounded-2xl bg-slate-900 border-2 border-amber-400/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black">
                            🔔 TRYING TO CALL YOU
                          </span>
                          <span className="text-xs font-black text-white">
                            {req.team_name} {req.slot_number ? `(Slot #${req.slot_number})` : ""}
                          </span>
                        </div>
                        <p className="text-xs text-indigo-200">Reason: &quot;{req.reason}&quot;</p>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRespondToCallRequest(req, "approved")}
                          className="px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer"
                        >
                          ✅ Allow &amp; Talk
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleRespondToCallRequest(
                              req,
                              "declined",
                              "Please join Discord Voice Lounge above or send screenshot in chat."
                            )
                          }
                          className="px-3 py-2 rounded-xl text-xs font-bold bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/40 cursor-pointer"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Full-Screen Touch Photo Lightbox ── */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[60] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full flex flex-col items-center gap-3"
          >
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="self-end h-10 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-black cursor-pointer"
            >
              ✕ Close Photo
            </button>
            <img
              src={lightboxImage}
              alt="Full size match proof"
              className="max-h-[82vh] w-auto object-contain rounded-2xl border border-white/20 shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return <div className={containerClasses}>{innerContent}</div>;
  }

  return (
    <div className={containerClasses} onClick={onClose}>
      <div className="w-full sm:max-w-3xl" onClick={(e) => e.stopPropagation()}>
        {innerContent}
      </div>
    </div>
  );
}
