import type {
  BattleEvent,
  BattleSnapshot,
  PlayerInput,
  RobotLoadout,
} from "./types";

export type PeerRole = "host" | "guest";

export interface IceCandidatePayload {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

/** Messages exchanged over Cloudflare Durable Object WebSocket (Signaling + Fallback Relay) */
export type SignalingMessage =
  | { type: "joined"; role: PeerRole; roomId: string; peers: number }
  | { type: "peer_joined"; peers: number }
  | { type: "peer_left" }
  | { type: "room_full" }
  | { type: "error"; message: string }
  | { type: "offer"; sdp: string }
  | { type: "answer"; sdp: string }
  | { type: "ice"; candidate: IceCandidatePayload }
  | { type: "relay"; channel: "state" | "events"; payload: string };

/** High-frequency unreliable channel messages (P2P DataChannel "state") */
export type StateChannelMessage =
  | { type: "input"; input: PlayerInput }
  | { type: "snapshot"; snapshot: BattleSnapshot }
  | { type: "ping"; sentAt: number }
  | { type: "pong"; sentAt: number };

/** Reliable ordered channel messages (P2P DataChannel "events") */
export type EventsChannelMessage =
  | { type: "loadout"; loadout: RobotLoadout; ready: boolean }
  | { type: "start_match"; hostLoadout: RobotLoadout; guestLoadout: RobotLoadout }
  | { type: "battle_events"; tick: number; events: BattleEvent[] }
  | { type: "rematch_request" }
  | { type: "return_lobby" };

export function generateRoomId(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let id = "";
  for (let i = 0; i < 6; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

export function normalizeRoomId(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}
