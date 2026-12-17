import { SignalingRoom } from "./SignalingRoom";

export { SignalingRoom };

const ROOM_ID_PATTERN = /^[A-Z0-9]{4,8}$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true, service: "blopun-signaling" });
    }

    if (url.pathname.startsWith("/api/ws/")) {
      const rawRoomId = url.pathname.slice("/api/ws/".length).toUpperCase();
      if (!ROOM_ID_PATTERN.test(rawRoomId)) {
        return Response.json(
          { error: "Invalid room ID (4-8 alphanumeric characters required)" },
          { status: 400 },
        );
      }

      const stub = env.SIGNALING_ROOM.getByName(rawRoomId);
      return stub.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
