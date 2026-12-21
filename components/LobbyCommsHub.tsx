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
import { sortVoicePeers } from "@/lib/webrtcVoice";
import { useGlobalVoice } from "@/components/GlobalVoiceProvider";
import { useDeviceProfile } from "@/lib/deviceCompat";
import { buildVoiceShareText, openWhatsAppShare, shareContent } from "@/lib/share";
import { SITE_URL } from "@/lib/config";
import { RefreshCircleButton } from "@/components/RefreshCircleButton";

export interface DiscordServerItem {
  id: string;
  title: string;
  badgeText?: string;
  slotNumber?: number | null;
  status?: string;
}

export interface LobbyCommsHubProps {
  eventId: string;
  eventTitle: string;
  mode: "player" | "admin";
  // Player-specific verified identity (strictly isolated, never exposes phone/email/UTR to peers)
  registrationId?: string;
  teamName?: string;
  slotNumber?: number | null;
  isConfirmed?: boolean;
  // Admin-specific squad list for initiating DMs
  verifiedSquads?: VerifiedSquadSummary[];
  // Optional Discord Left Server Rail (when multiple lobbies are active)
  servers?: DiscordServerItem[];
  onSelectServer?: (eventId: string) => void;
  // UI presentation
  embedded?: boolean;
  onClose?: () => void;
  defaultTab?: "general" | "private" | "voice";
  initialPrivateRegId?: string | null;
  onTabChange?: (tab: "general" | "private" | "voice") => void;
  onIncomingCallNotify?: (req: VoiceCallRequest) => void;
}

function serverShortCode(title: string): string {
  const match = title.match(/L(\d+)/i);
  if (match) return `L${match[1]}`;
  const words = title.trim().split(/\s+/);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return title.slice(0, 2).toUpperCase();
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
  servers,
  onSelectServer,
  embedded = false,
  onClose,
  defaultTab = "general",
  initialPrivateRegId = null,
  onTabChange,
  onIncomingCallNotify,
}: LobbyCommsHubProps) {
  const device = useDeviceProfile();
  const isAdmin = mode === "admin";
  const myPeerId = isAdmin ? "HOST_ADMIN" : registrationId || `guest_${eventId}`;
  const myDisplayName = isAdmin ? "HOST / OWNER" : teamName;

  // Active Discord Channel ("general" -> #general-chat, "private" -> #private-host-dm, "voice" -> #voice-lounge)
  const [activeTab, setActiveTab] = useState<"general" | "private" | "voice">(defaultTab);
  const [shareCopied, setShareCopied] = useState(false);

  const handleShareChannel = async (tab: "voice" | "general" = activeTab === "voice" ? "voice" : "general") => {
    const text = buildVoiceShareText({
      lobbyTitle: eventTitle,
      eventId,
      channelTab: tab,
    });
    const res = await shareContent({
      title: `${eventTitle} — ${tab === "voice" ? "Discord Voice Chat" : "Match Chat"}`,
      text,
      url: `${SITE_URL}/comms?event=${encodeURIComponent(eventId)}&tab=${tab}`,
    });
    if (res === "copied") {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    }
  };
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  const switchChannelTab = useCallback(
    (next: "general" | "private" | "voice") => {
      setActiveTab(next);
      onTabChange?.(next);
    },
    [onTabChange]
  );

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

  // Private DM State (Admin chooses which verified squad in this lobby to reply to)
  const [selectedPrivateSquadId, setSelectedPrivateSquadId] = useState<string>(
    isAdmin ? verifiedSquads[0]?.registration_id || "" : registrationId || ""
  );

  // Unread Counters
  const [unreadGeneral, setUnreadGeneral] = useState(0);
  const [unreadPrivateMap, setUnreadPrivateMap] = useState<Record<string, number>>({});

  // Persistent Cross-Site Voice Engine (keeps active voice calls alive across navigation!)
  const globalVoice = useGlobalVoice();
  const {
    inVoiceRoom,
    activeDirectCall,
    voicePeers,
    voicePolicy,
    myVoiceMuted,
    myDeafened,
    myListenOnly,
    voiceNotice,
    callElapsedSec,
    setVoiceNotice,
    setMinimizedFloat,
    watchCommsRoom,
    joinVoiceRoom,
    leaveVoiceRoom,
    toggleMic,
    toggleDeafen,
    adminVoiceControl,
    updateVoicePolicy,
    startDirectCall,
    endDirectCall,
  } = globalVoice;

  const [hostDndCalls, setHostDndCalls] = useState(false);
  const [voiceRequests, setVoiceRequests] = useState<VoiceCallRequest[]>([]);

  // Refs
  const channelRef = useRef<RealtimeChannel | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const activeTabRef = useRef(activeTab);
  const selectedPrivateRef = useRef(selectedPrivateSquadId);
  const messagesRef = useRef<LobbyMessage[]>([]);
  const voiceRequestsRef = useRef<VoiceCallRequest[]>([]);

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
    if (isAdmin && initialPrivateRegId) {
      setSelectedPrivateSquadId(initialPrivateRegId);
      setActiveTab("private");
    }
  }, [isAdmin, initialPrivateRegId]);

  useEffect(() => {
    if (isAdmin && !selectedPrivateSquadId && verifiedSquads.length > 0) {
      setSelectedPrivateSquadId(verifiedSquads[0].registration_id);
    }
  }, [isAdmin, verifiedSquads, selectedPrivateSquadId]);

  // Strict Verified Access Rule
  const hasVerifiedAccess = isAdmin || (isConfirmed && Boolean(registrationId) && Boolean(eventId));

  // Register room with persistent GlobalVoiceProvider so voice stays connected across all pages
  useEffect(() => {
    if (!hasVerifiedAccess || !eventId) return;
    watchCommsRoom({
      eventId,
      eventTitle,
      mode,
      myPeerId,
      myDisplayName,
      slotNumber: isAdmin ? null : slotNumber,
      registrationId,
    });
  }, [
    eventId,
    eventTitle,
    hasVerifiedAccess,
    isAdmin,
    mode,
    myDisplayName,
    myPeerId,
    registrationId,
    slotNumber,
    watchCommsRoom,
  ]);

  // Connect Supabase Realtime Text Chat Channel + Load Messages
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
      },
    });

    channelRef.current = ch;

    ch.on("broadcast", { event: "chat_message" }, ({ payload }) => {
      const msg = payload as LobbyMessage;
      if (!msg || msg.event_id !== eventId) return;

      // Privacy filter: captains ONLY receive General messages OR their OWN Private DM with Host
      if (msg.channel_type === "private" && !isAdmin && msg.target_reg_id !== registrationId) {
        return;
      }

      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        const next = [...prev, msg];
        saveCachedMessages(eventId, next);
        return next;
      });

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

    ch.on("broadcast", { event: "chat_moderate" }, ({ payload }) => {
      const data = payload as {
        action: "pin" | "unpin" | "delete" | "mute_general" | "unmute_general";
        messageId?: string;
      };
      if (!data) return;

      if (data.action === "mute_general") setIsGeneralMuted(true);
      else if (data.action === "unmute_general") setIsGeneralMuted(false);
      else if (data.messageId) {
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
      if (typeof data.hostDndCalls === "boolean") setHostDndCalls(data.hostDndCalls);
      if (typeof data.isGeneralMuted === "boolean") setIsGeneralMuted(data.isGeneralMuted);
    });

    ch.on("broadcast", { event: "voice_policy_update" }, ({ payload }) => {
      const data = payload as { hostDndCalls?: boolean };
      if (typeof data?.hostDndCalls === "boolean") setHostDndCalls(data.hostDndCalls);
    });

    ch.on("broadcast", { event: "voice_request_upsert" }, ({ payload }) => {
      const req = payload as VoiceCallRequest;
      if (!req || req.event_id !== eventId) return;

      setVoiceRequests((prev) => {
        const exists = prev.find((r) => r.id === req.id);
        const next = exists ? prev.map((r) => (r.id === req.id ? req : r)) : [req, ...prev];
        saveCachedVoiceRequests(eventId, next);
        return next;
      });

      if (isAdmin && req.status === "pending") {
        playAlertTone("call_ring");
        onIncomingCallNotify?.(req);
      }

      if (!isAdmin && req.registration_id === registrationId) {
        if (req.status === "approved") {
          playAlertTone("call_granted");
          setVoiceNotice("✅ Host accepted your private call! Connecting audio...");
          startDirectCall(
            {
              eventId,
              eventTitle,
              mode,
              myPeerId,
              myDisplayName,
              slotNumber: isAdmin ? null : slotNumber,
              registrationId,
            },
            {
              requestId: req.id,
              remotePeerId: "HOST_ADMIN",
              remoteLabel: "👑 HOST / OWNER",
              startedAt: Date.now(),
            }
          );
        } else if (req.status === "declined") {
          setVoiceNotice(req.host_note || "Host is busy right now — please send your message or screenshot in chat.");
        } else if (req.status === "ended") {
          endDirectCall();
          setVoiceNotice("Private voice call ended.");
        }
      }

      if (isAdmin && req.status === "ended") {
        endDirectCall();
      }
    });

    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        ch.send({
          type: "broadcast",
          event: "history_sync_request",
          payload: { peerId: myPeerId },
        });
      }
    });

    return () => {
      cancelled = true;
      // Leave persistent voice connections untouched inside GlobalVoiceProvider when navigating away!
      ch.unsubscribe();
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, myPeerId, hasVerifiedAccess]);

  useEffect(() => {
    if (activeTab === "general" || activeTab === "private") {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, activeTab, selectedPrivateSquadId]);

  const handleSelectPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setStatusFeedback("Please choose an image or screenshot from your gallery.");
      return;
    }
    setPendingPhotoFile(file);
    const reader = new FileReader();
    reader.onload = () => setPendingPhotoPreview(reader.result as string);
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleSendMessage = async (e?: React.FormEvent, overrideText?: string, overrideTag?: IssueTag) => {
    if (e) e.preventDefault();
    if (sendingMsg) return;

    const cleanText = (overrideText ?? draftText).trim();
    if (!cleanText && !pendingPhotoFile) return;

    if (activeTab === "general" && isGeneralMuted && !isAdmin) {
      setStatusFeedback("General chat is Host-only right now. Switch to Private Host DM to message Host.");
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
      setStatusFeedback("Pick a team on the left to message privately.");
      return;
    }

    setSendingMsg(true);
    setStatusFeedback(null);

    try {
      let uploadedImageUrl: string | null = null;
      if (pendingPhotoFile && !overrideText) {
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
        issue_tag: overrideTag || selectedIssueTag || (isAdmin && channelType === "general" ? "announcement" : null),
        is_pinned: false,
        is_deleted: false,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => {
        const next = [...prev, newMsg];
        saveCachedMessages(eventId, next);
        return next;
      });

      if (!overrideText) {
        setDraftText("");
        setSelectedIssueTag(null);
        setPendingPhotoFile(null);
        setPendingPhotoPreview(null);
      }

      await channelRef.current?.send({
        type: "broadcast",
        event: "chat_message",
        payload: newMsg,
      });

      await persistLobbyMessage(newMsg);
    } catch {
      setStatusFeedback("Failed to send message. Please check your network and retry.");
    } finally {
      setSendingMsg(false);
    }
  };

  const handleQuickIntruderReport = () => {
    setSelectedIssueTag("intruder");
    const slotText = slotNumber ? `Slot #${slotNumber}` : "my assigned slot";
    setDraftText(`🚨 INTRUDER IN ${slotText.toUpperCase()}! Host please kick unauthorized player from ${slotText}.`);
  };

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

  // ── 1-Click Persistent Discord Voice Lounge Join ──
  const handleJoinVoiceRoom = async () => {
    await joinVoiceRoom({
      eventId,
      eventTitle,
      mode,
      myPeerId,
      myDisplayName,
      slotNumber: isAdmin ? null : slotNumber,
      registrationId,
    });
  };

  const handleLeaveVoiceRoom = async () => {
    await leaveVoiceRoom();
  };

  const handleToggleMic = async () => {
    await toggleMic();
  };

  const handleToggleDeafen = () => {
    toggleDeafen();
  };

  const handleAdminVoiceControl = async (
    action: "grant_mic" | "revoke_mic" | "force_mute" | "kick_voice",
    targetPeerId: string
  ) => {
    await adminVoiceControl(action, targetPeerId);
  };

  const handleUpdateVoicePolicy = async (policy: VoiceRoomPolicy) => {
    if (!isAdmin) return;
    await updateVoicePolicy(policy);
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

  // Optional 1-on-1 Private Call Request (kept super simple & unobtrusive)
  const myPendingCallReq = useMemo(
    () =>
      !isAdmin
        ? voiceRequests.find((r) => r.registration_id === registrationId && r.status === "pending")
        : undefined,
    [isAdmin, registrationId, voiceRequests]
  );

  const handleRequestHostCall = async () => {
    if (isAdmin || !registrationId) return;
    if (hostDndCalls) {
      setVoiceNotice("🔕 Host paused private 1-on-1 calls right now — please talk in Discord Voice Lounge or Private Chat.");
      return;
    }
    if (myPendingCallReq) return;

    const req: VoiceCallRequest = {
      id: createUuid(),
      event_id: eventId,
      registration_id: registrationId,
      team_name: teamName,
      slot_number: slotNumber,
      reason: slotNumber ? `Slot #${slotNumber} query` : "Private host call request",
      status: "pending",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    setVoiceRequests((prev) => {
      const next = [req, ...prev];
      saveCachedVoiceRequests(eventId, next);
      return next;
    });
    setVoiceNotice("🔔 Private call request sent! Audio connects only when Host approves.");

    await channelRef.current?.send({
      type: "broadcast",
      event: "voice_request_upsert",
      payload: req,
    });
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
      await startDirectCall(
        {
          eventId,
          eventTitle,
          mode,
          myPeerId,
          myDisplayName,
          slotNumber: null,
          registrationId,
        },
        {
          requestId: req.id,
          remotePeerId: req.registration_id,
          remoteLabel: `${req.team_name}${req.slot_number ? ` (Slot #${req.slot_number})` : ""}`,
          startedAt: Date.now(),
        }
      );
    } else if (decision === "ended") {
      await endDirectCall();
    }
  };

  const handleEndDirectCall = async () => {
    if (!activeDirectCall) return;
    const req = voiceRequests.find((r) => r.id === activeDirectCall.requestId);
    await endDirectCall();
    if (req) await handleRespondToCallRequest(req, "ended", "Call ended");
  };

  const visibleMessages = useMemo(() => {
    if (activeTab === "general") return messages.filter((m) => m.channel_type === "general");
    if (activeTab === "private") {
      const threadId = isAdmin ? selectedPrivateSquadId : registrationId;
      return messages.filter((m) => m.channel_type === "private" && m.target_reg_id === threadId);
    }
    return [];
  }, [activeTab, isAdmin, messages, registrationId, selectedPrivateSquadId]);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.channel_type === "general" && m.is_pinned),
    [messages]
  );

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
    return Array.from(map.values()).sort((a, b) => (a.slot_number || 99) - (b.slot_number || 99));
  }, [messages, verifiedSquads]);

  const sortedPeers = useMemo(() => sortVoicePeers(Object.values(voicePeers)), [voicePeers]);
  const pendingCalls = useMemo(() => voiceRequests.filter((r) => r.status === "pending"), [voiceRequests]);
  const totalPrivateUnread = useMemo(
    () => Object.values(unreadPrivateMap).reduce((a, b) => a + b, 0),
    [unreadPrivateMap]
  );

  if (!hasVerifiedAccess) {
    return (
      <div className="rounded-3xl border-2 border-amber-300 bg-[#2B2D31] text-white p-6 text-center space-y-3 shadow-sm">
        <span className="text-4xl block">🔒</span>
        <h3 className="font-black text-base">Verified Slot Holders Only</h3>
        <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
          The Discord Match Server for <strong>{eventTitle}</strong> unlocks automatically once your slot payment is confirmed.
        </p>
      </div>
    );
  }

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  // Reusable Discord Channels Sidebar Content (used in desktop column AND mobile slide-over drawer)
  const renderDiscordSidebarContent = () => (
    <div className="flex w-full h-full bg-[#2B2D31] text-slate-200 select-none">
      {/* Leftmost Discord Server Rail (if multiple lobbies passed) */}
      {servers && servers.length > 0 && onSelectServer && (
        <div className="w-[62px] bg-[#1E1F22] py-3 flex flex-col items-center gap-2.5 overflow-y-auto no-scrollbar border-r border-black/30 shrink-0">
          {servers.map((srv) => {
            const active = srv.id === eventId;
            return (
              <button
                key={srv.id}
                type="button"
                onClick={() => {
                  onSelectServer(srv.id);
                  setMobileDrawerOpen(false);
                }}
                title={`${srv.title}${srv.slotNumber ? ` (Slot #${srv.slotNumber})` : ""}`}
                className="relative group flex items-center justify-center cursor-pointer"
              >
                <span
                  className={`absolute -left-[10px] w-1 rounded-r-full bg-white transition-all ${
                    active ? "h-8" : "h-0 group-hover:h-4"
                  }`}
                />
                <div
                  className={`w-11 h-11 flex flex-col items-center justify-center font-black text-xs transition-all ${
                    active
                      ? "rounded-2xl bg-[#5865F2] text-white shadow-lg"
                      : "rounded-full bg-[#313338] text-slate-300 hover:rounded-2xl hover:bg-[#5865F2] hover:text-white"
                  }`}
                >
                  <span>{serverShortCode(srv.title)}</span>
                  {srv.slotNumber && (
                    <span className="text-[8px] font-mono opacity-85">#{srv.slotNumber}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Channel List Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Server Header */}
        <div className="px-3.5 py-3 border-b border-black/25 bg-[#2B2D31] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h4 className="text-xs font-black text-white truncate">{eventTitle}</h4>
            <p className="text-[10px] font-bold text-[#FFB800] truncate">
              {isAdmin
                ? `👑 Host Console · ${verifiedSquads.length} squads`
                : slotNumber
                ? `🎯 Your Slot: #${slotNumber} · ${teamName}`
                : `✓ Verified · ${teamName}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            className="md:hidden w-7 h-7 rounded-lg bg-white/10 text-slate-200 flex items-center justify-center text-xs cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Channels Scroll Area */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {/* TEXT CHANNELS */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Text Channels
            </p>

            <button
              type="button"
              onClick={() => {
                switchChannelTab("general");
                setMobileDrawerOpen(false);
              }}
              className={`w-full px-2.5 py-2 rounded-lg text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                activeTab === "general"
                  ? "bg-[#404249] text-white"
                  : "text-slate-300 hover:bg-[#35373C] hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <span className="text-slate-400 font-black text-sm">#</span>
                <span>general-chat</span>
              </span>
              {unreadGeneral > 0 && activeTab !== "general" && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-black">
                  {unreadGeneral}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                switchChannelTab("private");
                setMobileDrawerOpen(false);
              }}
              className={`w-full px-2.5 py-2 rounded-lg text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                activeTab === "private"
                  ? "bg-[#404249] text-white"
                  : "text-slate-300 hover:bg-[#35373C] hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <span className="text-xs">🔒</span>
                <span>{isAdmin ? "private-squad-dms" : "private-host-dm"}</span>
              </span>
              {totalPrivateUnread > 0 && activeTab !== "private" && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-black">
                  {totalPrivateUnread}
                </span>
              )}
            </button>
          </div>

          {/* VOICE CHANNELS */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Voice Channels
            </p>

            <button
              type="button"
              onClick={() => {
                switchChannelTab("voice");
                setMobileDrawerOpen(false);
              }}
              className={`w-full px-2.5 py-2 rounded-lg text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                activeTab === "voice"
                  ? "bg-[#404249] text-white"
                  : "text-slate-300 hover:bg-[#35373C] hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <span className="text-emerald-400">🔊</span>
                <span>voice-lounge</span>
              </span>
              <span className="text-[10px] font-mono bg-black/30 px-1.5 py-0.5 rounded text-emerald-300">
                {sortedPeers.length}
              </span>
            </button>

            {/* Live Connected Users listed directly inside Voice Channel Sidebar (Discord style!) */}
            {sortedPeers.length > 0 && (
              <div className="pl-5 pr-1 pt-1 space-y-1">
                {sortedPeers.map((peer) => (
                  <div
                    key={peer.peerId}
                    className="flex items-center justify-between gap-1.5 py-1 px-2 rounded-md bg-black/20 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          peer.isSpeaking ? "bg-[#23A55A] ring-2 ring-[#23A55A]/40" : "bg-slate-500"
                        }`}
                      />
                      <span className="truncate font-bold text-slate-200">
                        {peer.role === "admin"
                          ? "👑 Host"
                          : peer.slotNumber
                          ? `#${peer.slotNumber} ${peer.teamName}`
                          : peer.teamName}
                      </span>
                    </div>
                    <span className="text-[10px] shrink-0">
                      {peer.isMuted ? "🔇" : "🎤"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Admin: Direct Captain Personal Private Chat List inside Sidebar */}
          {isAdmin && (
            <div className="space-y-1 pt-1 border-t border-white/10">
              <p className="px-2 pt-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Captain Private Chats ({adminPrivateThreads.length})
              </p>
              {adminPrivateThreads.length === 0 ? (
                <p className="px-2 py-1 text-[11px] text-slate-500">
                  No verified captains in this lobby yet.
                </p>
              ) : (
                <div className="space-y-0.5 max-h-48 overflow-y-auto no-scrollbar">
                  {adminPrivateThreads.map((sq) => {
                    const isSel = activeTab === "private" && selectedPrivateSquadId === sq.registration_id;
                    const unread = unreadPrivateMap[sq.registration_id] || 0;
                    return (
                      <button
                        key={`side-dm-${sq.registration_id}`}
                        type="button"
                        onClick={() => {
                          setSelectedPrivateSquadId(sq.registration_id);
                          setUnreadPrivateMap((prev) => ({ ...prev, [sq.registration_id]: 0 }));
                          switchChannelTab("private");
                          setMobileDrawerOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSel
                            ? "bg-[#5865F2] text-white"
                            : "text-slate-300 hover:bg-[#35373C] hover:text-white"
                        }`}
                      >
                        <span className="truncate flex items-center gap-1.5">
                          <span className="text-[10px]">👤</span>
                          <span className="truncate">
                            {sq.slot_number ? `#${sq.slot_number} ` : ""}
                            {sq.team_name}
                          </span>
                        </span>
                        {unread > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-black shrink-0">
                            {unread}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Classic Discord Bottom User Control Strip */}
        <div className="bg-[#232428] px-3 py-2.5 border-t border-black/30 flex items-center justify-between gap-2 shrink-0 safe-bottom">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#5865F2] text-white font-black text-xs flex items-center justify-center shrink-0">
              {isAdmin ? "👑" : slotNumber ? `#${slotNumber}` : teamName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-black text-white truncate">{myDisplayName}</p>
              <p className="text-[9px] text-emerald-400 font-bold truncate">
                {inVoiceRoom ? "🔊 Voice Connected" : slotNumber ? `Slot #${slotNumber}` : "Online"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {inVoiceRoom ? (
              <>
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs cursor-pointer ${
                    myVoiceMuted ? "bg-rose-500/20 text-rose-300" : "bg-white/10 text-white"
                  }`}
                  title={myVoiceMuted ? "Unmute Mic" : "Mute Mic"}
                >
                  {myVoiceMuted ? "🔇" : "🎤"}
                </button>
                <button
                  type="button"
                  onClick={handleLeaveVoiceRoom}
                  className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center text-xs cursor-pointer"
                  title="Disconnect Voice"
                >
                  📵
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveTab("voice");
                  handleJoinVoiceRoom();
                }}
                className="px-2 py-1.5 rounded-lg bg-[#23A55A] hover:bg-[#1e8e4c] text-white text-[10px] font-black cursor-pointer"
                title="Join Discord Voice Lounge"
              >
                🎧 Join
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const outerWrapper = embedded
    ? `bg-[#313338] border border-slate-800 rounded-2xl sm:rounded-3xl overflow-hidden shadow-xl flex text-white ${
        device.isNativeApp
          ? "h-[calc(100dvh-146px)] min-h-[420px]"
          : "h-[78vh] min-h-[540px] max-h-[840px]"
      }`
    : "fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 animate-in fade-in duration-150";

  const modalShell = embedded
    ? "flex w-full h-full min-h-0 overflow-hidden"
    : "bg-[#313338] text-white w-full sm:max-w-5xl h-[100dvh] sm:h-[88vh] sm:rounded-3xl overflow-hidden flex shadow-2xl border border-white/10";

  const mainDiscordShell = (
    <div className={modalShell}>
      {/* Desktop Persistent Discord Left Sidebar */}
      <aside className="hidden md:flex md:w-[290px] shrink-0 h-full border-r border-black/30">
        {renderDiscordSidebarContent()}
      </aside>

      {/* Mobile Slide-Over Channels & Servers Drawer */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/70 flex md:hidden"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div className="w-[82vw] max-w-[310px] h-full" onClick={(e) => e.stopPropagation()}>
            {renderDiscordSidebarContent()}
          </div>
        </div>
      )}

      {/* Right Main Discord Stage */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#313338]">
        {/* Top Channel Header */}
        <div className={`bg-[#2B2D31] border-b border-black/25 px-3 sm:px-4 py-2.5 shrink-0 ${embedded ? "" : "safe-top"}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                className="md:hidden h-9 px-2.5 rounded-lg bg-[#1E1F22] text-white text-xs font-black flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>☰</span>
                <span className="hidden xs:inline">Channels</span>
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-400 font-black">
                    {activeTab === "general" ? "#" : activeTab === "private" ? "🔒" : "🔊"}
                  </span>
                  <h3 className="text-sm sm:text-base font-black text-white truncate">
                    {activeTab === "general"
                      ? "general-chat"
                      : activeTab === "private"
                      ? isAdmin
                        ? "private-squad-dms"
                        : "private-host-dm"
                      : "voice-lounge"}
                  </h3>
                  <span className="hidden sm:inline-block text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-300 font-bold truncate max-w-[180px]">
                    {eventTitle}
                  </span>
                </div>
                <p className="text-[10px] text-slate-400 truncate">
                  {activeTab === "general"
                    ? "Verified slot buyers of this match + Host"
                    : activeTab === "private"
                    ? isAdmin
                      ? "Private 1-on-1 DM threads with squads"
                      : "Private chat directly with Owner/Host ONLY"
                    : "Discord-style open voice — see everyone by Slot #"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <RefreshCircleButton
                onRefresh={async () => {
                  const [msgs, reqs] = await Promise.all([
                    fetchLobbyMessages(eventId),
                    fetchVoiceRequests(eventId),
                  ]);
                  setMessages(msgs);
                  setVoiceRequests(reqs);
                }}
                tone="dark"
                size="md"
                title="Refresh chat & voice lounge"
              />
              <button
                type="button"
                onClick={() => handleShareChannel(activeTab === "voice" ? "voice" : "general")}
                className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white font-black text-[11px] flex items-center gap-1.5 cursor-pointer"
                title="Share direct invite link to this lobby chat / voice room"
              >
                <span>📤</span>
                <span className="hidden sm:inline">{shareCopied ? "Link Copied ✓" : "Share Invite"}</span>
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 w-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center font-bold text-sm cursor-pointer shrink-0"
                  aria-label="Close Match Discord"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Always-Visible Channel Menu Tabs (Desktop, Tablet & Mobile — never hidden!) */}
          <div className="grid grid-cols-3 gap-1.5 mt-2.5 bg-[#1E1F22] p-1 rounded-xl">
            <button
              type="button"
              onClick={() => switchChannelTab("general")}
              className={`py-2 px-2 rounded-lg text-[11px] font-black cursor-pointer truncate transition-colors ${
                activeTab === "general"
                  ? "bg-[#5865F2] text-white shadow-xs"
                  : "text-slate-300 hover:text-white hover:bg-white/5"
              }`}
            >
              # General Chat{unreadGeneral > 0 ? ` (${unreadGeneral})` : ""}
            </button>
            <button
              type="button"
              onClick={() => switchChannelTab("private")}
              className={`py-2 px-2 rounded-lg text-[11px] font-black cursor-pointer truncate transition-colors ${
                activeTab === "private"
                  ? "bg-[#5865F2] text-white shadow-xs"
                  : "text-slate-300 hover:text-white hover:bg-white/5"
              }`}
            >
              🔒 {isAdmin ? `Captain DMs (${adminPrivateThreads.length})` : "Host Private DM"}
              {totalPrivateUnread > 0 ? ` • ${totalPrivateUnread}` : ""}
            </button>
            <button
              type="button"
              onClick={() => switchChannelTab("voice")}
              className={`py-2 px-2 rounded-lg text-[11px] font-black cursor-pointer truncate transition-colors ${
                activeTab === "voice"
                  ? "bg-[#23A55A] text-white shadow-xs"
                  : "text-slate-300 hover:text-white hover:bg-white/5"
              }`}
            >
              🔊 Voice ({sortedPeers.length})
            </button>
          </div>
        </div>

        {/* Active 1-on-1 Private Call Bar */}
        {activeDirectCall && (
          <div className="bg-[#23A55A] text-white px-4 py-2 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping shrink-0" />
              <span className="text-xs font-black truncate">
                📞 Private Call with {activeDirectCall.remoteLabel} • {formatTimer(callElapsedSec)}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <RefreshCircleButton
                onRefresh={async () => {
                  const [msgs, reqs] = await Promise.all([
                    fetchLobbyMessages(eventId),
                    fetchVoiceRequests(eventId),
                  ]);
                  setMessages(msgs);
                  setVoiceRequests(reqs);
                }}
                tone="dark"
                size="md"
                title="Refresh chat & voice lounge"
              />
              <button
                type="button"
                onClick={handleToggleMic}
                className="px-2.5 py-1 rounded-lg bg-black/25 text-xs font-black cursor-pointer"
              >
                {myVoiceMuted ? "🔇 Unmute" : "🎤 Mute"}
              </button>
              <button
                type="button"
                onClick={handleEndDirectCall}
                className="px-2.5 py-1 rounded-lg bg-rose-600 text-xs font-black cursor-pointer"
              >
                End
              </button>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* CHAT WORKSPACE (#general-chat & 🔒 private-host-dm)                */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {(activeTab === "general" || activeTab === "private") && (
          <div className="flex-1 flex flex-col md:flex-row min-h-0">
            {/* Admin Private Squad Picker */}
            {activeTab === "private" && isAdmin && (
              <div className="md:w-60 bg-[#2B2D31] border-b md:border-b-0 md:border-r border-black/25 p-2 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto no-scrollbar shrink-0">
                <p className="hidden md:block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-2 py-1">
                  Verified Teams ({adminPrivateThreads.length})
                </p>
                {adminPrivateThreads.length === 0 ? (
                  <p className="text-xs text-slate-400 p-2">No verified squads yet.</p>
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
                        className={`px-3 py-2 rounded-xl text-left text-xs font-bold flex items-center justify-between gap-2 shrink-0 cursor-pointer transition-colors ${
                          isSel
                            ? "bg-[#5865F2] text-white"
                            : "bg-[#1E1F22] text-slate-300 hover:bg-[#35373C]"
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="block truncate font-black">{sq.team_name}</span>
                          <span className="text-[10px] font-mono opacity-80">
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

            <div className="flex-1 flex flex-col min-h-0">
              {/* Simple Sub-Banner */}
              {activeTab === "general" ? (
                <div className="bg-[#2B2D31]/60 border-b border-black/20 px-4 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-300 shrink-0">
                  <span>
                    {isGeneralMuted
                      ? "🔒 General Chat muted by Host — use Private Host DM"
                      : "💬 Only Slot # & Team Name shown — report intruders or share photos here"}
                  </span>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => handleModerate(isGeneralMuted ? "unmute_general" : "mute_general")}
                      className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-black text-amber-300 cursor-pointer shrink-0"
                    >
                      {isGeneralMuted ? "🔊 Unmute" : "🔇 Mute Chat"}
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-[#5865F2]/15 border-b border-[#5865F2]/30 px-4 py-1.5 flex items-center justify-between gap-2 text-[11px] text-indigo-200 shrink-0">
                  <span>
                    {isAdmin
                      ? `🔒 Private DM with ${
                          adminPrivateThreads.find((t) => t.registration_id === selectedPrivateSquadId)
                            ?.team_name || "Squad"
                        }`
                      : "🔒 Confidential 1-on-1 chat with Owner/Host ONLY (hidden from all other teams)"}
                  </span>
                  {!isAdmin && !hostDndCalls && (
                    <button
                      type="button"
                      onClick={handleRequestHostCall}
                      disabled={Boolean(myPendingCallReq) || Boolean(activeDirectCall)}
                      className="px-2.5 py-1 rounded-lg bg-[#23A55A] hover:bg-[#1e8e4c] disabled:opacity-50 text-white text-[10px] font-black cursor-pointer shrink-0"
                    >
                      {myPendingCallReq ? "⏳ Calling…" : "📞 Call Host"}
                    </button>
                  )}
                </div>
              )}

              {/* Pinned Message Banner */}
              {activeTab === "general" && pinnedMessages.length > 0 && (
                <div className="bg-[#FFB800]/15 border-b border-[#FFB800]/30 px-4 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-200 shrink-0">
                  <span className="truncate font-bold">
                    📌 {pinnedMessages[pinnedMessages.length - 1].message}
                  </span>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() =>
                        handleModerate("unpin", pinnedMessages[pinnedMessages.length - 1].id)
                      }
                      className="text-[10px] font-black underline shrink-0 cursor-pointer"
                    >
                      Unpin
                    </button>
                  )}
                </div>
              )}

              {/* Discord Message Stream */}
              <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3">
                {loadingMsgs ? (
                  <div className="text-center py-12 text-xs text-slate-400 font-bold">
                    Loading Discord channel…
                  </div>
                ) : visibleMessages.length === 0 ? (
                  <div className="text-center py-12 px-4 space-y-2">
                    <div className="w-14 h-14 rounded-full bg-[#404249] text-2xl flex items-center justify-center mx-auto">
                      {activeTab === "general" ? "#" : "🔒"}
                    </div>
                    <h4 className="text-base font-black text-white">
                      {activeTab === "general"
                        ? `Welcome to #general-chat`
                        : "Private Chat with Host / Owner"}
                    </h4>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
                      {activeTab === "general"
                        ? "All verified teams in this match can chat here, report slot intruders, or share gallery screenshots."
                        : "Only you and the Host/Owner can read messages or photos sent here."}
                    </p>
                  </div>
                ) : (
                  visibleMessages.map((msg) => {
                    const isHostMsg = msg.sender_role === "admin";
                    const tagInfo = msg.issue_tag ? ISSUE_TAG_META[msg.issue_tag] : null;
                    return (
                      <div
                        key={msg.id}
                        className="flex items-start gap-3 hover:bg-[#2E3035] px-2 py-1.5 rounded-xl transition-colors"
                      >
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center font-black text-xs shrink-0 mt-0.5 ${
                            isHostMsg
                              ? "bg-[#FFB800] text-slate-950"
                              : "bg-[#5865F2] text-white"
                          }`}
                        >
                          {isHostMsg
                            ? "👑"
                            : msg.sender_slot
                            ? `#${msg.sender_slot}`
                            : msg.sender_name.slice(0, 2).toUpperCase()}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-xs font-black ${
                                isHostMsg ? "text-[#FFB800]" : "text-white"
                              }`}
                            >
                              {isHostMsg
                                ? "HOST / OWNER"
                                : msg.sender_slot
                                ? `Slot #${msg.sender_slot} · ${msg.sender_name}`
                                : msg.sender_name}
                            </span>

                            {tagInfo && (
                              <span
                                className={`px-1.5 py-0.2 rounded border font-black text-[9px] ${tagInfo.colorClass}`}
                              >
                                {tagInfo.badge}
                              </span>
                            )}

                            <span className="text-[10px] font-mono text-slate-400">
                              {formatChatTime(msg.created_at)}
                            </span>
                          </div>

                          {msg.image_url && (
                            <button
                              type="button"
                              onClick={() => setLightboxImage(msg.image_url!)}
                              className="block rounded-xl overflow-hidden border border-white/10 cursor-zoom-in max-w-[260px]"
                            >
                              <img
                                src={msg.image_url}
                                alt="Shared screenshot"
                                className="w-full max-h-56 object-cover bg-black/40"
                              />
                            </button>
                          )}

                          {msg.message && (
                            <p className="text-xs sm:text-sm text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
                              {msg.message}
                            </p>
                          )}

                          {isAdmin && (
                            <div className="flex items-center gap-3 pt-0.5 text-[10px] font-bold text-slate-400">
                              {activeTab === "general" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleModerate(msg.is_pinned ? "unpin" : "pin", msg.id)
                                  }
                                  className="hover:text-amber-300 cursor-pointer"
                                >
                                  {msg.is_pinned ? "Unpin" : "📌 Pin"}
                                </button>
                              )}
                              {msg.sender_role === "captain" &&
                                msg.sender_reg_id &&
                                activeTab === "general" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedPrivateSquadId(msg.sender_reg_id!);
                                      setActiveTab("private");
                                    }}
                                    className="hover:text-indigo-300 cursor-pointer"
                                  >
                                    🔒 Reply Privately
                                  </button>
                                )}
                              <button
                                type="button"
                                onClick={() => handleModerate("delete", msg.id)}
                                className="hover:text-rose-400 cursor-pointer"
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

              {/* Quick 1-Tap Helpers */}
              <div className="px-3 py-1.5 border-t border-black/20 bg-[#2B2D31]/50 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                {!isAdmin ? (
                  <>
                    <button
                      type="button"
                      onClick={handleQuickIntruderReport}
                      className="px-2.5 py-1 rounded-full text-[11px] font-black bg-rose-500/20 text-rose-200 border border-rose-500/40 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      🚨 Report Slot Intruder{slotNumber ? ` (#${slotNumber})` : ""}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("voice")}
                      className="px-2.5 py-1 rounded-full text-[11px] font-black bg-[#23A55A]/20 text-emerald-200 border border-[#23A55A]/40 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      🔊 Join Voice Chat
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftText("👢 Checking room right now — kicking intruder!")
                      }
                      className="px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-200 border border-emerald-500/40 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      ⚡ &quot;Kicking Intruder Now&quot;
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftText("⏰ Starting match in 3 minutes — join your allotted slot only!")
                      }
                      className="px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-500/20 text-amber-200 border border-amber-500/40 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      ⚡ &quot;Starting in 3 Mins&quot;
                    </button>
                  </>
                )}
              </div>

              {/* Pending Photo Preview */}
              {pendingPhotoPreview && (
                <div className="bg-[#2B2D31] border-t border-black/25 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    <img
                      src={pendingPhotoPreview}
                      alt="Attached preview"
                      className="w-10 h-10 rounded-lg object-cover border border-white/20"
                    />
                    <span className="text-xs font-bold text-slate-200">
                      Photo attached &amp; ready to send
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingPhotoFile(null);
                      setPendingPhotoPreview(null);
                    }}
                    className="text-xs font-bold text-rose-400 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}

              {statusFeedback && (
                <div className="bg-amber-500/20 border-t border-amber-500/40 px-3 py-1.5 text-[11px] font-bold text-amber-200 shrink-0">
                  {statusFeedback}
                </div>
              )}

              {/* Discord Style Message Input */}
              <form
                onSubmit={handleSendMessage}
                className="p-2.5 sm:p-3 bg-[#313338] border-t border-black/20 flex items-center gap-2 shrink-0 safe-bottom"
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
                  className="h-11 px-3 rounded-xl bg-[#383A40] hover:bg-[#404249] text-slate-200 font-black text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
                  title="Send photo from phone gallery"
                >
                  <span className="text-base">➕</span>
                  <span className="hidden sm:inline">Photo</span>
                </button>

                <input
                  type="text"
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  disabled={activeTab === "general" && isGeneralMuted && !isAdmin}
                  placeholder={
                    activeTab === "general"
                      ? `Message #general-chat`
                      : `Message Host / Owner privately`
                  }
                  className="flex-1 min-w-0 h-11 rounded-xl bg-[#383A40] px-3.5 text-sm text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-[#5865F2]"
                />

                <button
                  type="submit"
                  disabled={sendingMsg || (!draftText.trim() && !pendingPhotoFile)}
                  className="h-11 px-4 rounded-xl bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-40 text-white font-black text-xs sm:text-sm shrink-0 cursor-pointer"
                >
                  {sendingMsg ? "⏳" : "Send"}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* VOICE WORKSPACE (🔊 voice-lounge)                                  */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {activeTab === "voice" && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#1E1F22] safe-bottom">
            {voiceNotice && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2 text-xs font-bold text-amber-200 flex items-center justify-between gap-2">
                <span>{voiceNotice}</span>
                <button
                  type="button"
                  onClick={() => setVoiceNotice(null)}
                  className="font-black cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Simple Voice Lounge Header Card */}
            <div className="rounded-2xl bg-[#2B2D31] border border-white/10 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                  <span>🔊</span>
                  <span>Discord Voice Lounge</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#23A55A]/20 text-emerald-300 border border-[#23A55A]/40">
                    {sortedPeers.length} In Voice
                  </span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Everyone in this match can join, see which <strong>Slot #</strong> is speaking, and tell Host who to kick. Private details stay hidden!
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleShareChannel("voice")}
                  className="px-3 py-2 rounded-xl text-xs font-black bg-[#5865F2]/20 hover:bg-[#5865F2]/35 border border-[#5865F2]/40 text-indigo-200 cursor-pointer flex items-center gap-1.5"
                  title="Share direct Voice Chat invite link with squad or captains"
                >
                  <span>📤</span>
                  <span>{shareCopied ? "Link Copied ✓" : "Share Voice Link"}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openWhatsAppShare(
                      buildVoiceShareText({
                        lobbyTitle: eventTitle,
                        eventId,
                        channelTab: "voice",
                      })
                    )
                  }
                  className="px-3 py-2 rounded-xl text-xs font-black bg-[#25D366] hover:bg-[#20bd5a] text-black cursor-pointer flex items-center gap-1.5"
                  title="Invite teammates via WhatsApp"
                >
                  <span>💬</span>
                  <span>WhatsApp</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateVoicePolicy(voicePolicy === "open" ? "locked" : "open")
                    }
                    className={`px-3 py-2 rounded-xl text-xs font-black cursor-pointer ${
                      voicePolicy === "locked"
                        ? "bg-amber-500 text-slate-950"
                        : "bg-white/10 text-slate-200 hover:bg-white/20"
                    }`}
                  >
                    {voicePolicy === "locked" ? "🔒 Host-Only Mic" : "🔓 Open Voice (All)"}
                  </button>
                )}

                {!inVoiceRoom ? (
                  <button
                    type="button"
                    onClick={handleJoinVoiceRoom}
                    className="px-5 py-2.5 rounded-xl text-xs font-black bg-[#23A55A] hover:bg-[#1e8e4c] text-white shadow-lg cursor-pointer flex items-center gap-1.5"
                  >
                    <span>🎧</span>
                    <span>Join Voice Chat</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setMinimizedFloat(true)}
                      className="px-3.5 py-2.5 rounded-xl text-xs font-black bg-[#5865F2] hover:bg-[#4752C4] text-white cursor-pointer flex items-center gap-1.5"
                      title="Keep call running in floating mini-window while browsing other pages"
                    >
                      <span>📌</span>
                      <span>Float Window</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLeaveVoiceRoom}
                      className="px-4 py-2.5 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-500 text-white cursor-pointer flex items-center gap-1.5"
                    >
                      <span>📵</span>
                      <span>Disconnect</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Discord Participant Tiles (Shows ONLY Avatar + Slot # + Team Name — zero private info!) */}
            {sortedPeers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-[#2B2D31]/50 py-10 text-center space-y-2">
                <span className="text-4xl block">🎧</span>
                <p className="text-sm font-black text-white">No one is in Voice right now</p>
                <p className="text-xs text-slate-400 max-w-xs mx-auto">
                  Tap <strong>Join Voice Chat</strong> above to talk with Host &amp; fellow teams in this lobby!
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {sortedPeers.map((peer) => {
                  const isMe = peer.peerId === myPeerId;
                  return (
                    <div
                      key={peer.peerId}
                      className={`rounded-2xl p-4 bg-[#2B2D31] border-2 flex flex-col items-center text-center gap-2 transition-all ${
                        peer.isSpeaking
                          ? "border-[#23A55A] shadow-lg shadow-emerald-500/20"
                          : "border-white/5"
                      }`}
                    >
                      <div className="relative">
                        <div
                          className={`w-14 h-14 rounded-full flex items-center justify-center font-black text-base ${
                            peer.role === "admin"
                              ? "bg-[#FFB800] text-slate-950"
                              : "bg-[#5865F2] text-white"
                          }`}
                        >
                          {peer.role === "admin"
                            ? "👑"
                            : peer.slotNumber
                            ? `#${peer.slotNumber}`
                            : peer.teamName.slice(0, 2).toUpperCase()}
                        </div>
                        <span className="absolute -bottom-1 -right-1 text-xs bg-[#1E1F22] rounded-full px-1.5 py-0.5 border border-white/10">
                          {peer.listenOnly ? "👂" : peer.isMuted ? "🔇" : "🎤"}
                        </span>
                      </div>

                      <div className="min-w-0 w-full space-y-0.5">
                        <span
                          className={`inline-block px-2 py-0.2 rounded text-[10px] font-black font-mono ${
                            peer.role === "admin"
                              ? "bg-amber-400/20 text-amber-300"
                              : "bg-indigo-500/25 text-indigo-200"
                          }`}
                        >
                          {peer.role === "admin"
                            ? "HOST / OWNER"
                            : peer.slotNumber
                            ? `SLOT #${peer.slotNumber}`
                            : "VERIFIED SLOT"}
                        </span>
                        <p className="text-xs font-black text-white truncate">
                          {peer.teamName} {isMe ? "(You)" : ""}
                        </p>
                      </div>

                      {isAdmin && peer.role !== "admin" && (
                        <div className="flex items-center gap-1.5 pt-1 border-t border-white/10 w-full justify-center">
                          <button
                            type="button"
                            onClick={() => handleAdminVoiceControl("force_mute", peer.peerId)}
                            className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-300 text-[10px] font-bold cursor-pointer"
                            title="Mute user"
                          >
                            🔇 Mute
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdminVoiceControl("kick_voice", peer.peerId)}
                            className="px-2 py-1 rounded-lg bg-rose-500/20 text-rose-300 text-[10px] font-bold cursor-pointer"
                            title="Disconnect from voice"
                          >
                            👢 Kick
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Easy Bottom Voice Dock */}
            {inVoiceRoom && (
              <div className="rounded-2xl bg-[#2B2D31] border border-white/10 p-3 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className={`py-3 rounded-xl text-xs font-black cursor-pointer ${
                    !myVoiceMuted ? "bg-[#23A55A] text-white" : "bg-[#1E1F22] text-slate-300"
                  }`}
                >
                  {myVoiceMuted ? "🔇 Unmute" : "🎤 Mic On"}
                </button>
                <button
                  type="button"
                  onClick={handleToggleDeafen}
                  className={`py-3 rounded-xl text-xs font-black cursor-pointer ${
                    myDeafened ? "bg-rose-600 text-white" : "bg-[#1E1F22] text-slate-300"
                  }`}
                >
                  {myDeafened ? "🔇 Deafened" : "🔊 Audio On"}
                </button>
                {!isAdmin ? (
                  <button
                    type="button"
                    onClick={() => {
                      const slotMsg = slotNumber
                        ? `🚨 Host please check Slot #${slotNumber} (${teamName}) — speaking in Voice!`
                        : `🚨 Host please help ${teamName} in Voice!`;
                      handleSendMessage(undefined, slotMsg, "intruder");
                      setVoiceNotice("📢 Alerted Host in #general-chat with your Slot #!");
                    }}
                    className="py-3 rounded-xl text-xs font-black bg-[#FFB800] text-slate-950 cursor-pointer"
                  >
                    🚨 Ping Host
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleLeaveVoiceRoom}
                    className="py-3 rounded-xl text-xs font-black bg-rose-600 text-white cursor-pointer"
                  >
                    📵 Leave
                  </button>
                )}
              </div>
            )}

            {/* Admin Permission Queue for Optional Private 1-on-1 Calls */}
            {isAdmin && (
              <div className="rounded-2xl bg-[#2B2D31] border border-white/10 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-black text-white">
                    📞 Private 1-on-1 Call Requests ({pendingCalls.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleDnd}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                      hostDndCalls ? "bg-rose-600 text-white" : "bg-emerald-500/20 text-emerald-300"
                    }`}
                  >
                    {hostDndCalls ? "🔕 Private Calls Paused" : "🔔 Accepting Private Calls"}
                  </button>
                </div>

                {pendingCalls.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    No private 1-on-1 call requests right now.
                  </p>
                ) : (
                  pendingCalls.map((req) => (
                    <div
                      key={req.id}
                      className="rounded-xl bg-[#1E1F22] border border-amber-400/50 p-3 flex items-center justify-between gap-2 flex-wrap"
                    >
                      <div>
                        <p className="text-xs font-black text-white">
                          {req.team_name} {req.slot_number ? `(Slot #${req.slot_number})` : ""}
                        </p>
                        <p className="text-[11px] text-slate-400">{req.reason}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRespondToCallRequest(req, "approved")}
                          className="px-3 py-1.5 rounded-lg bg-[#23A55A] text-white text-xs font-black cursor-pointer"
                        >
                          ✅ Allow
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRespondToCallRequest(req, "declined")}
                          className="px-3 py-1.5 rounded-lg bg-rose-600/30 text-rose-200 text-xs font-bold cursor-pointer"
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
        )}
      </div>

      {/* Fullscreen Touch Photo Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
        >
          <div className="relative max-w-2xl w-full flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="self-end h-10 px-4 rounded-xl bg-white/15 text-white text-xs font-black cursor-pointer"
            >
              ✕ Close Photo
            </button>
            <img
              src={lightboxImage}
              alt="Full size proof"
              className="max-h-[82vh] w-auto object-contain rounded-2xl border border-white/20"
            />
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return <div className={outerWrapper}>{mainDiscordShell}</div>;
  }

  return (
    <div className={outerWrapper} onClick={onClose}>
      <div className="w-full sm:max-w-5xl" onClick={(e) => e.stopPropagation()}>
        {mainDiscordShell}
      </div>
    </div>
  );
}
