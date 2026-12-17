import type {
  EventsChannelMessage,
  PeerRole,
  SignalingMessage,
  StateChannelMessage,
} from "../../shared/protocol";
import { normalizeRoomId } from "../../shared/protocol";

export type TransportMode = "connecting" | "webrtc" | "ws-relay" | "disconnected";

export interface OnlineSessionCallbacks {
  onJoined: (role: PeerRole, roomId: string, peers: number) => void;
  onPeerConnected: (transport: "webrtc" | "ws-relay") => void;
  onTransportChange: (mode: TransportMode) => void;
  onPeerLeft: () => void;
  onError: (message: string) => void;
  onStateMessage: (msg: StateChannelMessage) => void;
  onEventsMessage: (msg: EventsChannelMessage) => void;
  onRttUpdate: (rttMs: number) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

const FALLBACK_TIMEOUT_MS = 5500;

export class OnlineSession {
  public role: PeerRole = "host";
  public roomId = "";
  public transport: TransportMode = "connecting";
  public rttMs = 0;

  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private stateChannel: RTCDataChannel | null = null;
  private eventsChannel: RTCDataChannel | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private fallbackTimer: number | null = null;
  private pingTimer: number | null = null;
  private wsKeepAliveTimer: number | null = null;
  private peerConnectedNotified = false;
  private closed = false;
  private callbacks: OnlineSessionCallbacks;

  constructor(callbacks: OnlineSessionCallbacks) {
    this.callbacks = callbacks;
  }

  public connect(rawRoomId: string): void {
    const roomId = normalizeRoomId(rawRoomId);
    if (roomId.length < 4) {
      this.callbacks.onError("ルームIDは4〜8文字の英数字で入力してください。");
      return;
    }

    this.roomId = roomId;
    this.closed = false;
    this.peerConnectedNotified = false;
    this.setTransport("connecting");

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/api/ws/${roomId}`;

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.wsKeepAliveTimer = window.setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send("ping");
        }
      }, 20000);
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string" || ev.data === "pong") return;
      let msg: SignalingMessage;
      try {
        msg = JSON.parse(ev.data) as SignalingMessage;
      } catch {
        return;
      }
      void this.handleSignaling(msg);
    };

    ws.onerror = () => {
      if (!this.closed) {
        this.callbacks.onError("シグナリングサーバーへの接続に失敗しました。");
      }
    };

    ws.onclose = () => {
      if (!this.closed && this.transport !== "webrtc") {
        this.setTransport("disconnected");
        this.callbacks.onPeerLeft();
      }
    };
  }

  private setTransport(mode: TransportMode): void {
    if (this.transport === mode) return;
    this.transport = mode;
    this.callbacks.onTransportChange(mode);
  }

  private sendSignaling(msg: SignalingMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private async handleSignaling(msg: SignalingMessage): Promise<void> {
    if (this.closed) return;

    switch (msg.type) {
      case "room_full":
        this.callbacks.onError("このルームは満員です（最大2人）。");
        this.close();
        return;

      case "error":
        this.callbacks.onError(msg.message);
        return;

      case "joined":
        this.role = msg.role;
        this.roomId = msg.roomId;
        this.callbacks.onJoined(msg.role, msg.roomId, msg.peers);
        if (msg.peers === 2) {
          this.preparePeerConnection();
          this.armFallbackTimer();
        }
        return;

      case "peer_joined":
        // Both peers are now in the room; Host initiates WebRTC Offer
        this.preparePeerConnection();
        this.armFallbackTimer();
        if (this.role === "host") {
          await this.createAndSendOffer();
        }
        return;

      case "offer":
        if (this.role === "guest") {
          await this.handleOffer(msg.sdp);
        }
        return;

      case "answer":
        if (this.role === "host" && this.pc) {
          await this.pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
          await this.flushIceCandidates();
        }
        return;

      case "ice":
        if (this.pc && this.pc.remoteDescription) {
          try {
            await this.pc.addIceCandidate(msg.candidate);
          } catch {
            // Ignore late/invalid ICE candidate
          }
        } else {
          this.pendingCandidates.push(msg.candidate);
        }
        return;

      case "relay":
        // Fallback WebSocket relay packet
        if (this.transport !== "webrtc") {
          this.activateFallbackRelay();
        }
        this.dispatchRawPayload(msg.channel, msg.payload);
        return;

      case "peer_left":
        this.teardownPeerConnection();
        this.peerConnectedNotified = false;
        this.setTransport("connecting");
        this.callbacks.onPeerLeft();
        return;
    }
  }

  private preparePeerConnection(): void {
    this.teardownPeerConnection();

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;
    this.pendingCandidates = [];

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignaling({
          type: "ice",
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.closed) return;
      if (pc.connectionState === "failed") {
        this.activateFallbackRelay();
      } else if (
        pc.connectionState === "disconnected" &&
        this.transport === "webrtc"
      ) {
        // Fall back to WS relay if signaling socket is still open
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.activateFallbackRelay();
        } else {
          this.callbacks.onPeerLeft();
        }
      }
    };

    if (this.role === "host") {
      const stateCh = pc.createDataChannel("state", {
        ordered: false,
        maxRetransmits: 0,
      });
      const eventsCh = pc.createDataChannel("events", {
        ordered: true,
      });
      this.bindChannel("state", stateCh);
      this.bindChannel("events", eventsCh);
    } else {
      pc.ondatachannel = (ev) => {
        const ch = ev.channel;
        if (ch.label === "state") {
          this.bindChannel("state", ch);
        } else if (ch.label === "events") {
          this.bindChannel("events", ch);
        }
      };
    }
  }

  private bindChannel(kind: "state" | "events", ch: RTCDataChannel): void {
    if (kind === "state") {
      this.stateChannel = ch;
    } else {
      this.eventsChannel = ch;
    }

    ch.onopen = () => {
      this.checkWebRtcReady();
    };

    ch.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      this.dispatchRawPayload(kind, ev.data);
    };
  }

  private checkWebRtcReady(): void {
    if (
      this.stateChannel?.readyState === "open" &&
      this.eventsChannel?.readyState === "open"
    ) {
      this.clearFallbackTimer();
      this.setTransport("webrtc");
      this.startPingLoop();
      if (!this.peerConnectedNotified) {
        this.peerConnectedNotified = true;
        this.callbacks.onPeerConnected("webrtc");
      }
    }
  }

  private armFallbackTimer(): void {
    this.clearFallbackTimer();
    this.fallbackTimer = window.setTimeout(() => {
      if (!this.closed && this.transport !== "webrtc") {
        this.activateFallbackRelay();
      }
    }, FALLBACK_TIMEOUT_MS);
  }

  private clearFallbackTimer(): void {
    if (this.fallbackTimer !== null) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  private activateFallbackRelay(): void {
    if (this.closed || this.transport === "webrtc") return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    this.clearFallbackTimer();
    this.setTransport("ws-relay");
    this.startPingLoop();
    if (!this.peerConnectedNotified) {
      this.peerConnectedNotified = true;
      this.callbacks.onPeerConnected("ws-relay");
    }
  }

  private async createAndSendOffer(): Promise<void> {
    if (!this.pc) return;
    try {
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      if (offer.sdp) {
        this.sendSignaling({ type: "offer", sdp: offer.sdp });
      }
    } catch {
      this.activateFallbackRelay();
    }
  }

  private async handleOffer(sdp: string): Promise<void> {
    if (!this.pc) {
      this.preparePeerConnection();
    }
    if (!this.pc) return;
    try {
      await this.pc.setRemoteDescription({ type: "offer", sdp });
      await this.flushIceCandidates();
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      if (answer.sdp) {
        this.sendSignaling({ type: "answer", sdp: answer.sdp });
      }
    } catch {
      this.activateFallbackRelay();
    }
  }

  private async flushIceCandidates(): Promise<void> {
    if (!this.pc) return;
    const list = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const c of list) {
      try {
        await this.pc.addIceCandidate(c);
      } catch {
        // Ignore
      }
    }
  }

  private dispatchRawPayload(kind: "state" | "events", raw: string): void {
    if (kind === "state") {
      let msg: StateChannelMessage;
      try {
        msg = JSON.parse(raw) as StateChannelMessage;
      } catch {
        return;
      }
      if (msg.type === "ping") {
        this.sendState({ type: "pong", sentAt: msg.sentAt });
        return;
      }
      if (msg.type === "pong") {
        const rtt = Math.max(1, Math.round(performance.now() - msg.sentAt));
        this.rttMs = this.rttMs === 0 ? rtt : Math.round(this.rttMs * 0.6 + rtt * 0.4);
        this.callbacks.onRttUpdate(this.rttMs);
        return;
      }
      this.callbacks.onStateMessage(msg);
      return;
    }

    let msg: EventsChannelMessage;
    try {
      msg = JSON.parse(raw) as EventsChannelMessage;
    } catch {
      return;
    }
    this.callbacks.onEventsMessage(msg);
  }

  public sendState(msg: StateChannelMessage): void {
    const raw = JSON.stringify(msg);
    if (
      this.transport === "webrtc" &&
      this.stateChannel?.readyState === "open"
    ) {
      this.stateChannel.send(raw);
    } else if (
      this.transport === "ws-relay" &&
      this.ws?.readyState === WebSocket.OPEN
    ) {
      this.sendSignaling({ type: "relay", channel: "state", payload: raw });
    }
  }

  public sendEvent(msg: EventsChannelMessage): void {
    const raw = JSON.stringify(msg);
    if (
      this.transport === "webrtc" &&
      this.eventsChannel?.readyState === "open"
    ) {
      this.eventsChannel.send(raw);
    } else if (
      this.transport === "ws-relay" &&
      this.ws?.readyState === WebSocket.OPEN
    ) {
      this.sendSignaling({ type: "relay", channel: "events", payload: raw });
    }
  }

  private startPingLoop(): void {
    if (this.pingTimer !== null) return;
    this.pingTimer = window.setInterval(() => {
      if (this.transport === "webrtc" || this.transport === "ws-relay") {
        this.sendState({ type: "ping", sentAt: performance.now() });
      }
    }, 1200);
  }

  private teardownPeerConnection(): void {
    this.clearFallbackTimer();
    if (this.stateChannel) {
      this.stateChannel.close();
      this.stateChannel = null;
    }
    if (this.eventsChannel) {
      this.eventsChannel.close();
      this.eventsChannel = null;
    }
    if (this.pc) {
      this.pc.close();
      this.pc = null;
    }
  }

  public close(): void {
    this.closed = true;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.wsKeepAliveTimer !== null) {
      clearInterval(this.wsKeepAliveTimer);
      this.wsKeepAliveTimer = null;
    }
    this.teardownPeerConnection();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setTransport("disconnected");
  }
}
