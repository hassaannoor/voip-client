const roomInput = document.querySelector("#room");
const roomForm = document.querySelector("#room-form");
const joinButton = document.querySelector("#join");
const copyButton = document.querySelector("#copy-link");
const muteButton = document.querySelector("#mute");
const leaveButton = document.querySelector("#leave");
const statusText = document.querySelector("#status");
const participantCount = document.querySelector("#participant-count");
const liveDot = document.querySelector(".live-dot");
const remoteAudio = document.querySelector("#remote-audio");

const queryRoom = new URLSearchParams(location.search).get("room");
const generatedRoom = crypto.randomUUID();
roomInput.value = /^[a-zA-Z0-9_-]{1,48}$/.test(queryRoom ?? "")
  ? queryRoom
  : generatedRoom;

let socket;
let localStream;
let clientId;
let joined = false;
let muted = false;
const peers = new Map();

function setStatus(message) {
  statusText.textContent = message;
}

function updateParticipants() {
  const count = peers.size + (joined ? 1 : 0);
  participantCount.textContent = joined
    ? `${count} participant${count === 1 ? "" : "s"} in this room`
    : "Not in a room";
  liveDot.classList.toggle("active", joined);
}

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function closePeer(id) {
  const peer = peers.get(id);
  if (!peer) return;
  peer.connection.close();
  peer.audio?.remove();
  peers.delete(id);
  updateParticipants();
}

function closePeers() {
  for (const id of peers.keys()) closePeer(id);
}

function setupPeer(id) {
  if (id === clientId || peers.has(id)) return peers.get(id);

  const connection = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
  const peer = { connection, pendingCandidates: [], audio: null };
  peers.set(id, peer);

  for (const track of localStream.getTracks()) {
    connection.addTrack(track, localStream);
  }

  connection.onicecandidate = ({ candidate }) => {
    if (candidate) send({ type: "ice", target: id, data: candidate });
  };

  connection.ontrack = ({ streams }) => {
    if (peer.audio || !streams[0]) return;
    peer.audio = document.createElement("audio");
    peer.audio.autoplay = true;
    peer.audio.playsInline = true;
    peer.audio.srcObject = streams[0];
    remoteAudio.append(peer.audio);
    peer.audio.play().catch(() => setStatus("Tap the page to enable remote audio."));
  };

  connection.onconnectionstatechange = () => {
    if (connection.connectionState === "failed") {
      setStatus("A direct connection failed. This network may require a TURN relay.");
    }
  };

  updateParticipants();
  return peer;
}

async function flushCandidates(peer) {
  for (const candidate of peer.pendingCandidates.splice(0)) {
    await peer.connection.addIceCandidate(candidate);
  }
}

async function handleSignal(message) {
  const peer = setupPeer(message.from);
  if (!peer) return;
  const { connection } = peer;

  try {
    if (message.type === "offer") {
      await connection.setRemoteDescription(message.data);
      await flushCandidates(peer);
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      send({ type: "answer", target: message.from, data: connection.localDescription });
    } else if (message.type === "answer") {
      await connection.setRemoteDescription(message.data);
      await flushCandidates(peer);
    } else if (message.type === "ice") {
      if (connection.remoteDescription) {
        await connection.addIceCandidate(message.data);
      } else {
        peer.pendingCandidates.push(message.data);
      }
    }
  } catch {
    setStatus("Could not establish a connection with a participant.");
  }
}

async function startRoom(room) {
  setStatus("Waiting for microphone permission…");
  joinButton.disabled = true;

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(
      `${scheme}//${location.host}/api/rooms/${encodeURIComponent(room)}/signal`,
    );

    socket.addEventListener("message", async ({ data }) => {
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }

      if (message.type === "welcome") {
        clientId = message.id;
        joined = true;
        for (const id of message.peers) {
          const peer = setupPeer(id);
          if (clientId.localeCompare(id) < 0) {
            const offer = await peer.connection.createOffer();
            await peer.connection.setLocalDescription(offer);
            send({ type: "offer", target: id, data: peer.connection.localDescription });
          }
        }
        setStatus("Connected. Share the link to invite someone.");
        muteButton.disabled = false;
        leaveButton.disabled = false;
        roomInput.disabled = true;
        copyButton.disabled = false;
        updateParticipants();
      } else if (message.type === "peer-joined") {
        const peer = setupPeer(message.id);
        if (peer && clientId.localeCompare(message.id) < 0) {
          const offer = await peer.connection.createOffer();
          await peer.connection.setLocalDescription(offer);
          send({ type: "offer", target: message.id, data: peer.connection.localDescription });
        }
      } else if (message.type === "peer-left") {
        closePeer(message.id);
      } else if (["offer", "answer", "ice"].includes(message.type)) {
        await handleSignal(message);
      }
    });

    socket.addEventListener("close", () => {
      if (joined || localStream) {
        stopRoom();
        setStatus("Connection closed. Join again to reconnect.");
      }
    });
    socket.addEventListener("error", () => setStatus("Could not connect to the room."));
    socket.addEventListener("open", () => setStatus("Connecting to room…"));
  } catch (error) {
    localStream?.getTracks().forEach((track) => track.stop());
    localStream = null;
    joinButton.disabled = false;
    setStatus(
      error.name === "NotAllowedError"
        ? "Microphone permission was denied."
        : "Could not access a microphone. Check your browser and connection.",
    );
  }
}

function stopRoom() {
  joined = false;
  closePeers();
  localStream?.getTracks().forEach((track) => track.stop());
  localStream = null;
  clientId = null;
  muted = false;
  muteButton.textContent = "Mute mic";
  muteButton.disabled = true;
  leaveButton.disabled = true;
  joinButton.disabled = false;
  roomInput.disabled = false;
  copyButton.disabled = false;
  updateParticipants();
}

roomForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const room = roomInput.value.trim();
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(room)) {
    setStatus("Use 1–48 letters, numbers, dashes, or underscores.");
    return;
  }
  history.replaceState(null, "", `?room=${encodeURIComponent(room)}`);
  startRoom(room);
});

muteButton.addEventListener("click", () => {
  muted = !muted;
  for (const track of localStream.getAudioTracks()) track.enabled = !muted;
  muteButton.textContent = muted ? "Unmute mic" : "Mute mic";
  setStatus(muted ? "Microphone muted." : "Microphone on.");
});

leaveButton.addEventListener("click", () => {
  stopRoom();
  socket?.close();
  socket = null;
  setStatus("You left the room.");
});

copyButton.addEventListener("click", async () => {
  const room = roomInput.value.trim();
  const link = new URL(location.href);
  link.searchParams.set("room", room);
  try {
    await navigator.clipboard.writeText(link.href);
    setStatus("Invite link copied.");
  } catch {
    setStatus("Copy is unavailable. Share the room name instead.");
  }
});

updateParticipants();
