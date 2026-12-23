# Cloudflare VoIP

A lightweight, browser-to-browser voice calling app. Cloudflare Workers serves the
web client and Durable Objects coordinate room signaling; audio travels directly
between browsers using WebRTC. No account or phone number is required.

## Run locally

Requirements: Node.js 18+ and a Cloudflare account with Wrangler installed.

```sh
npm test
npm run dev
```

Open the local URL Wrangler prints, allow microphone access, and share the room
link with another person. Microphone access requires HTTPS or `localhost`.

## Deploy

```sh
npm run deploy
```

The included Wrangler configuration serves `public/` as static assets and routes
`/api/*` requests through the Worker. It creates a SQLite-backed Durable Object
for signaling. Cloudflare account setup and current Workers/Durable Objects
quotas apply; the app does not require paid Cloudflare products.

## Scope and connectivity

This is a peer-to-peer voice room, not a PSTN/phone-number service. It uses a
free public STUN server to help browsers discover direct network paths, but
does not include a TURN relay or media server. Some networks block direct
WebRTC connections, so calls are not guaranteed to connect everywhere. Audio
is sent between participants by WebRTC; the signaling service only relays
connection setup messages.
