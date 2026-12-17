import { DurableObject } from "cloudflare:workers";
import type { PeerRole, SignalingMessage } from "../shared/protocol";

interface SocketMeta {
  role: PeerRole;
  roomId: string;
}

export class SignalingRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Allow lightweight keep-alive pings without waking the Durable Object from hibernation
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  override async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get("Upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const roomId = url.pathname.split("/").pop()?.toUpperCase() ?? "UNKNOWN";

    const activeSockets = this.ctx
      .getWebSockets()
      .filter((s) => s.readyState === WebSocket.OPEN);

    const occupiedRoles = new Set<PeerRole>();
    for (const sock of activeSockets) {
      const meta = sock.deserializeAttachment() as SocketMeta | null;
      if (meta?.role) {
        occupiedRoles.add(meta.role);
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // Room capacity is strictly 2 players (host + guest)
    if (occupiedRoles.size >= 2) {
      this.ctx.acceptWebSocket(server, ["rejected"]);
      const fullMsg: SignalingMessage = { type: "room_full" };
      server.send(JSON.stringify(fullMsg));
      server.close(1008, "Room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    const role: PeerRole = occupiedRoles.has("host") ? "guest" : "host";
    const meta: SocketMeta = { role, roomId };

    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment(meta);

    const peerCount = occupiedRoles.size + 1;

    const joinedMsg: SignalingMessage = {
      type: "joined",
      role,
      roomId,
      peers: peerCount,
    };
    server.send(JSON.stringify(joinedMsg));

    // Notify existing peer that opponent connected
    const peerJoinedMsg: SignalingMessage = {
      type: "peer_joined",
      peers: peerCount,
    };
    for (const other of activeSockets) {
      try {
        other.send(JSON.stringify(peerJoinedMsg));
      } catch {
        // Ignore stale socket
      }
    }

    console.log(
      JSON.stringify({
        event: "room_join",
        roomId,
        role,
        peers: peerCount,
      }),
    );

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") return;

    let parsed: SignalingMessage;
    try {
      parsed = JSON.parse(message) as SignalingMessage;
    } catch {
      return;
    }

    // Relay WebRTC signaling packets & fallback relay packets to the other peer
    if (
      parsed.type === "offer" ||
      parsed.type === "answer" ||
      parsed.type === "ice" ||
      parsed.type === "relay"
    ) {
      const peers = this.ctx.getWebSockets();
      for (const peer of peers) {
        if (peer !== ws && peer.readyState === WebSocket.OPEN) {
          try {
            peer.send(message);
          } catch {
            // Ignore failed send
          }
        }
      }
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
  ): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    try {
      ws.close(code, reason);
    } catch {
      // Already closed
    }

    if (!meta) return;

    console.log(
      JSON.stringify({
        event: "room_leave",
        roomId: meta.roomId,
        role: meta.role,
        code,
      }),
    );

    const leftMsg: SignalingMessage = { type: "peer_left" };
    const serialized = JSON.stringify(leftMsg);
    for (const other of this.ctx.getWebSockets()) {
      if (other !== ws && other.readyState === WebSocket.OPEN) {
        try {
          other.send(serialized);
        } catch {
          // Ignore stale socket
        }
      }
    }
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error(
      JSON.stringify({
        event: "ws_error",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    await this.webSocketClose(ws, 1011, "WebSocket error");
  }
}
