const ROOM_NAME = /^[a-zA-Z0-9_-]{1,48}$/;
const MAX_SIGNAL_LENGTH = 64 * 1024;
const MAX_PARTICIPANTS = 8;
const SIGNAL_TYPES = new Set(["offer", "answer", "ice"]);

export function isRoomName(value) {
  return typeof value === "string" && ROOM_NAME.test(value);
}

function isSignalMessage(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    SIGNAL_TYPES.has(value.type) &&
    typeof value.target === "string" &&
    value.target.length > 0 &&
    value.target.length <= 64 &&
    Object.hasOwn(value, "data")
  );
}

function socketId(socket) {
  return socket.deserializeAttachment()?.id;
}

export class VoiceRoom {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    if (request.method !== "GET") {
      return new Response("Method not allowed", { status: 405 });
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("WebSocket upgrade required", { status: 426 });
    }

    const peers = this.state.getWebSockets();
    if (peers.length >= MAX_PARTICIPANTS) {
      return new Response("Room is full", { status: 409 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const id = crypto.randomUUID();

    server.serializeAttachment({ id });
    this.state.acceptWebSocket(server);
    server.send(JSON.stringify({
      type: "welcome",
      id,
      peers: peers.map(socketId).filter(Boolean),
    }));

    for (const peer of peers) {
      peer.send(JSON.stringify({ type: "peer-joined", id }));
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    if (typeof message !== "string" || message.length > MAX_SIGNAL_LENGTH) {
      socket.close(1009, "Invalid message size");
      return;
    }

    let data;
    try {
      data = JSON.parse(message);
    } catch {
      socket.close(1003, "Invalid message");
      return;
    }

    if (!isSignalMessage(data)) {
      return;
    }

    const target = this.state.getWebSockets().find(
      (peer) => socketId(peer) === data.target,
    );
    if (target) {
      target.send(JSON.stringify({
        type: data.type,
        from: socketId(socket),
        data: data.data,
      }));
    }
  }

  webSocketClose(socket) {
    const id = socketId(socket);
    for (const peer of this.state.getWebSockets()) {
      if (peer !== socket) {
        peer.send(JSON.stringify({ type: "peer-left", id }));
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const match = new URL(request.url).pathname.match(
      /^\/api\/rooms\/([a-zA-Z0-9_-]{1,48})\/signal$/,
    );

    if (match) {
      const id = env.VOICE_ROOMS.idFromName(match[1]);
      return env.VOICE_ROOMS.get(id).fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
