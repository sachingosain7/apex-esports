import type { RealtimeChannel } from "@supabase/supabase-js";
import type { SenderRole, VoicePeerState } from "@/lib/lobbyComms";

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

export interface VoiceSignalPayload {
  type: "offer" | "answer" | "ice";
  scope: "stage" | "direct";
  fromPeerId: string;
  toPeerId: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

/**
 * Monitors audio volume on a MediaStream using Web Audio API AnalyserNode
 * so Discord-style participant cards glow green when a squad or host is talking.
 */
export function attachVoiceActivityDetector(
  stream: MediaStream,
  onSpeakingChange: (speaking: boolean) => void
): () => void {
  if (typeof window === "undefined" || stream.getAudioTracks().length === 0) {
    return () => {};
  }

  let closed = false;
  let audioCtx: AudioContext | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastSpeaking = false;
  let silenceFrames = 0;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return () => {};
    audioCtx = new AudioCtx();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.5;
    src.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);

    timer = setInterval(() => {
      if (closed) return;
      const track = stream.getAudioTracks()[0];
      if (!track || !track.enabled || track.readyState !== "live") {
        if (lastSpeaking) {
          lastSpeaking = false;
          onSpeakingChange(false);
        }
        return;
      }

      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length;

      if (avg > 14) {
        silenceFrames = 0;
        if (!lastSpeaking) {
          lastSpeaking = true;
          onSpeakingChange(true);
        }
      } else {
        silenceFrames++;
        if (lastSpeaking && silenceFrames > 4) {
          lastSpeaking = false;
          onSpeakingChange(false);
        }
      }
    }, 120);
  } catch {
    return () => {};
  }

  return () => {
    closed = true;
    if (timer) clearInterval(timer);
    try {
      audioCtx?.close();
    } catch {}
  };
}

/**
 * WebRTC Multi-Peer & Direct-Call Manager powered by Supabase Realtime Broadcast signaling.
 * Works across mobile Android/iOS browsers and desktop without needing external TURN/SFU setup.
 */
export class LobbyWebRTCManager {
  private channel: RealtimeChannel | null = null;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
  private remoteAudios = new Map<string, HTMLAudioElement>();
  private vadCleanups = new Map<string, () => void>();
  private myPeerId: string;
  private isDeafened = false;

  private onRemoteSpeaking?: (peerId: string, speaking: boolean) => void;
  private onLocalSpeaking?: (speaking: boolean) => void;
  private onConnectionState?: (peerKey: string, state: RTCPeerConnectionState) => void;

  constructor(
    myPeerId: string,
    callbacks?: {
      onRemoteSpeaking?: (peerId: string, speaking: boolean) => void;
      onLocalSpeaking?: (speaking: boolean) => void;
      onConnectionState?: (peerKey: string, state: RTCPeerConnectionState) => void;
    }
  ) {
    this.myPeerId = myPeerId;
    this.onRemoteSpeaking = callbacks?.onRemoteSpeaking;
    this.onLocalSpeaking = callbacks?.onLocalSpeaking;
    this.onConnectionState = callbacks?.onConnectionState;
  }

  setChannel(channel: RealtimeChannel | null) {
    this.channel = channel;
  }

  setMyPeerId(peerId: string) {
    this.myPeerId = peerId;
  }

  async acquireMicrophone(initiallyMuted: boolean): Promise<{ stream: MediaStream | null; listenOnly: boolean; error?: string }> {
    if (this.localStream) {
      this.setMicEnabled(!initiallyMuted);
      return { stream: this.localStream, listenOnly: false };
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return { stream: null, listenOnly: true, error: "Microphone unavailable in this browser — joined in Listen-Only mode." };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      this.localStream = stream;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = !initiallyMuted;
      });
      const cleanupVad = attachVoiceActivityDetector(stream, (speaking) => {
        this.onLocalSpeaking?.(speaking);
      });
      this.vadCleanups.set("__local__", cleanupVad);
      return { stream, listenOnly: false };
    } catch {
      return {
        stream: null,
        listenOnly: true,
        error: "Mic permission not granted — joined Listen-Only so you can still hear Host & Squads.",
      };
    }
  }

  setMicEnabled(enabled: boolean) {
    if (!this.localStream) return;
    this.localStream.getAudioTracks().forEach((t) => {
      t.enabled = enabled;
    });
    if (!enabled) {
      this.onLocalSpeaking?.(false);
    }
  }

  setDeafened(deafened: boolean) {
    this.isDeafened = deafened;
    this.remoteAudios.forEach((audio) => {
      audio.muted = deafened;
    });
  }

  private peerKey(scope: "stage" | "direct", remotePeerId: string) {
    return `${scope}:${remotePeerId}`;
  }

  private createPeerConnection(scope: "stage" | "direct", remotePeerId: string): RTCPeerConnection {
    const key = this.peerKey(scope, remotePeerId);
    const existing = this.peers.get(key);
    if (existing) {
      existing.close();
      this.peers.delete(key);
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.peers.set(key, pc);

    if (this.localStream && this.localStream.getAudioTracks().length > 0) {
      this.localStream.getAudioTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
    } else {
      // Listen-only transceiver so players without a mic can still receive Host audio
      pc.addTransceiver("audio", { direction: "recvonly" });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && this.channel) {
        this.channel.send({
          type: "broadcast",
          event: "voice_signal",
          payload: {
            type: "ice",
            scope,
            fromPeerId: this.myPeerId,
            toPeerId: remotePeerId,
            candidate: event.candidate.toJSON(),
          } satisfies VoiceSignalPayload,
        });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (!remoteStream) return;

      let audio = this.remoteAudios.get(key);
      if (!audio) {
        audio = document.createElement("audio");
        audio.autoplay = true;
        audio.setAttribute("playsinline", "true");
        audio.style.display = "none";
        document.body.appendChild(audio);
        this.remoteAudios.set(key, audio);
      }
      audio.muted = this.isDeafened;
      audio.srcObject = remoteStream;
      audio.play().catch(() => {});

      const oldVad = this.vadCleanups.get(key);
      if (oldVad) oldVad();
      const cleanup = attachVoiceActivityDetector(remoteStream, (speaking) => {
        this.onRemoteSpeaking?.(remotePeerId, speaking);
      });
      this.vadCleanups.set(key, cleanup);
    };

    pc.onconnectionstatechange = () => {
      this.onConnectionState?.(key, pc.connectionState);
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.closePeer(scope, remotePeerId);
      }
    };

    return pc;
  }

  async initiateConnection(scope: "stage" | "direct", remotePeerId: string) {
    if (!this.channel || remotePeerId === this.myPeerId) return;
    const pc = this.createPeerConnection(scope, remotePeerId);
    const offer = await pc.createOffer({ offerToReceiveAudio: true });
    await pc.setLocalDescription(offer);

    await this.channel.send({
      type: "broadcast",
      event: "voice_signal",
      payload: {
        type: "offer",
        scope,
        fromPeerId: this.myPeerId,
        toPeerId: remotePeerId,
        sdp: pc.localDescription?.toJSON(),
      } satisfies VoiceSignalPayload,
    });
  }

  async handleSignal(payload: VoiceSignalPayload) {
    if (payload.toPeerId !== this.myPeerId || payload.fromPeerId === this.myPeerId) return;
    const key = this.peerKey(payload.scope, payload.fromPeerId);

    if (payload.type === "offer" && payload.sdp) {
      const pc = this.createPeerConnection(payload.scope, payload.fromPeerId);
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));

      const queued = this.pendingIce.get(key) || [];
      for (const c of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      this.pendingIce.delete(key);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await this.channel?.send({
        type: "broadcast",
        event: "voice_signal",
        payload: {
          type: "answer",
          scope: payload.scope,
          fromPeerId: this.myPeerId,
          toPeerId: payload.fromPeerId,
          sdp: pc.localDescription?.toJSON(),
        } satisfies VoiceSignalPayload,
      });
    } else if (payload.type === "answer" && payload.sdp) {
      const pc = this.peers.get(key);
      if (pc && pc.signalingState !== "stable") {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const queued = this.pendingIce.get(key) || [];
        for (const c of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        this.pendingIce.delete(key);
      }
    } else if (payload.type === "ice" && payload.candidate) {
      const pc = this.peers.get(key);
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
      } else {
        const list = this.pendingIce.get(key) || [];
        list.push(payload.candidate);
        this.pendingIce.set(key, list);
      }
    }
  }

  closePeer(scope: "stage" | "direct", remotePeerId: string) {
    const key = this.peerKey(scope, remotePeerId);
    const pc = this.peers.get(key);
    if (pc) {
      try {
        pc.close();
      } catch {}
      this.peers.delete(key);
    }
    this.pendingIce.delete(key);

    const vad = this.vadCleanups.get(key);
    if (vad) {
      vad();
      this.vadCleanups.delete(key);
    }

    const audio = this.remoteAudios.get(key);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      this.remoteAudios.delete(key);
    }
    this.onRemoteSpeaking?.(remotePeerId, false);
  }

  closeScope(scope: "stage" | "direct") {
    Array.from(this.peers.keys())
      .filter((k) => k.startsWith(`${scope}:`))
      .forEach((k) => {
        const remoteId = k.slice(scope.length + 1);
        this.closePeer(scope, remoteId);
      });
  }

  destroyAll() {
    this.closeScope("stage");
    this.closeScope("direct");

    const localVad = this.vadCleanups.get("__local__");
    if (localVad) localVad();
    this.vadCleanups.clear();

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
  }
}

export function sortVoicePeers(peers: VoicePeerState[]): VoicePeerState[] {
  return [...peers].sort((a, b) => {
    if (a.role === "admin" && b.role !== "admin") return -1;
    if (b.role === "admin" && a.role !== "admin") return 1;
    if (a.hasMicPermission !== b.hasMicPermission) return a.hasMicPermission ? -1 : 1;
    if (a.handRaised !== b.handRaised) return a.handRaised ? -1 : 1;
    return (a.slotNumber || 99) - (b.slotNumber || 99);
  });
}

export function buildHostGreetingPeer(role: SenderRole): string {
  return role === "admin" ? "HOST_ADMIN" : "CAPTAIN";
}
