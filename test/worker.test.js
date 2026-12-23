import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { isRoomName, VoiceRoom } from "../src/worker.js";

const nativeResponse = globalThis.Response;

class MockResponse {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status;
    this.webSocket = init.webSocket;
  }
}

class MockSocket {
  constructor() {
    this.messages = [];
    this.readyState = 1;
  }

  send(message) {
    this.messages.push(JSON.parse(message));
  }

  close() {
    this.readyState = 3;
  }

  serializeAttachment(attachment) {
    this.attachment = attachment;
  }

  deserializeAttachment() {
    return this.attachment;
  }
}

class MockState {
  sockets = [];

  acceptWebSocket(socket) {
    this.sockets.push(socket);
  }

  getWebSockets() {
    return this.sockets.filter((socket) => socket.readyState === 1);
  }
}

class MockWebSocketPair {
  constructor() {
    return [new MockSocket(), new MockSocket()];
  }
}

before(() => {
  globalThis.Response = MockResponse;
  globalThis.WebSocketPair = MockWebSocketPair;
});

after(() => {
  globalThis.Response = nativeResponse;
  delete globalThis.WebSocketPair;
});

test("room names only allow short URL-safe identifiers", () => {
  assert.equal(isRoomName("team-42_room"), true);
  assert.equal(isRoomName(""), false);
  assert.equal(isRoomName("../private"), false);
  assert.equal(isRoomName("x".repeat(49)), false);
});

test("joining a room sends a peer list and notifies existing sockets", async () => {
  const state = new MockState();
  const room = new VoiceRoom(state);
  const request = () => new Request("https://example.test/", {
    headers: { Upgrade: "websocket" },
  });

  const first = await room.fetch(request());
  const second = await room.fetch(request());
  const firstSocket = state.sockets[0];
  const secondSocket = state.sockets[1];

  assert.equal(first.status, 101);
  assert.equal(second.status, 101);
  assert.deepEqual(firstSocket.messages[0].peers, []);
  assert.deepEqual(secondSocket.messages[0].peers, [firstSocket.attachment.id]);
  assert.deepEqual(firstSocket.messages[1], {
    type: "peer-joined",
    id: secondSocket.attachment.id,
  });
});

test("signaling is relayed only to the addressed participant", async () => {
  const state = new MockState();
  const room = new VoiceRoom(state);
  const request = new Request("https://example.test/", {
    headers: { Upgrade: "websocket" },
  });
  await room.fetch(request);
  await room.fetch(request);
  const [sender, recipient] = state.sockets;

  room.webSocketMessage(sender, JSON.stringify({
    type: "offer",
    target: recipient.attachment.id,
    data: { type: "offer", sdp: "test" },
  }));
  room.webSocketMessage(sender, JSON.stringify({
    type: "offer",
    target: "missing-peer",
    data: { type: "offer", sdp: "test" },
  }));
  room.webSocketMessage(sender, JSON.stringify({
    type: "unexpected",
    target: recipient.attachment.id,
    data: {},
  }));

  assert.deepEqual(recipient.messages.at(-1), {
    type: "offer",
    from: sender.attachment.id,
    data: { type: "offer", sdp: "test" },
  });
  assert.equal(recipient.messages.length, 2);
});

test("non-upgrade requests are rejected", async () => {
  const room = new VoiceRoom(new MockState());
  const response = await room.fetch(new Request("https://example.test/"));
  assert.equal(response.status, 426);
});

test("room size is capped at eight participants", async () => {
  const state = new MockState();
  for (let index = 0; index < 8; index += 1) {
    const socket = new MockSocket();
    socket.serializeAttachment({ id: `participant-${index}` });
    state.acceptWebSocket(socket);
  }
  const room = new VoiceRoom(state);
  const request = new Request("https://example.test/", {
    headers: { Upgrade: "websocket" },
  });

  const response = await room.fetch(request);

  assert.equal(response.status, 409);
  assert.equal(state.sockets.length, 8);
});
