# Nexus Team Workspace

Nexus is a React and TypeScript chat workspace with a Node.js WebSocket server and optional MongoDB persistence. The app opens in an interactive demo featuring an example product team. Select **Go live** to join a room shared with other browser sessions.

## Run locally

Use Node.js 24 and run the following commands in separate terminals.

```sh
cd backend
npm ci
npm run dev
```

```sh
cd frontend
npm ci
npm run dev
```

Open the URL printed by Vite. To try live chat, open the app in two browser profiles or an additional private window. Choose **Go live** in both and join the same room with different names. Tabs in the same browser profile share an identity.

The backend listens on port 8080 by default and uses process memory when `MONGODB_URI` is unset. Configure `MONGODB_URI` in `backend/.env` for history that survives restarts. A configured database must connect and initialize its indexes before the server accepts connections.

Set `PORT` for a different backend port and `VITE_WS_URL` in `frontend/.env` when the address differs from the development default of `ws://localhost:8080`. Production defaults to the page's host at `/ws`, which requires forwarding WebSocket upgrades to the backend. Set `VITE_WS_URL` before building if the backend has its own public endpoint.

## Change log

### 2026-11-28 · Workspace redesign and reliable delivery

#### Product experience

- Rebuilt the interface around room navigation, a conversation pane, and room details. On narrower screens the side panels become drawers so the conversation and composer keep the available width.
- Added a populated demo that works without a backend. Demo messages stay in the current page session.
- Added live room switching, invite links that prefill the room name, and a room member roster. Each connection subscribes to one room at a time. Multiple tabs with the same browser identity appear as one online member.
- Added quoted replies, older-message pagination, and search across loaded messages and sender names. Replies retain a short snapshot of the original text. Use Ctrl or Cmd + K to open search.
- Added per-room drafts and saved messages in browser storage. The room details panel shows saved previews and can jump to a saved message when it is loaded.
- Added connection and send status, optimistic sends, and retry or discard controls for failed sends so users can see what happened to a message. Enter sends, Shift + Enter inserts a new line, and the composer includes quick emoji.

#### System design

- **Ordered room writes.** The server keeps membership in maps keyed by room. A per-room queue serializes writes and initial history snapshots so a join cannot miss a write between reading history and subscribing to live events. Independent rooms can progress in parallel.
- **Persist before broadcast.** A message gets a server-generated ID and timestamp. Only a successful store write leads to a broadcast, which confirms the optimistic message in the sender's UI.
- **Idempotent retries.** The browser keeps unconfirmed sends in an in-memory outbox and reuses their request IDs after reconnecting. The server checks the room, browser identity, and request ID before inserting. MongoDB enforces uniqueness on that combination.
- **Cursor-based history.** Initial history is 40 messages. Older pages use a message ID cursor and a compound room and message ID index in MongoDB. Reconnects use the latest known ID to fetch up to 160 missing messages. If the cursor is missing or the gap is larger, the client receives a fresh recent page and can page back.
- **Connection safeguards.** The client retries with exponential backoff and jitter. The server uses ping/pong heartbeats to drop stale sockets and applies payload, frame-rate, pending-work, and send-buffer limits. The server also checks that reply targets belong to the sender's room.
- **Existing history.** The MongoDB store keeps the original collection and message fields. Existing messages can still load and receive replies even when they have no browser identity or request ID.

#### Scope and verification

Anyone who knows a guest room's name can join it. Browser identities support presence and retry deduplication. Bookmarks and drafts stay in the browser. The outbox survives connection loss during a live session and clears when the session closes. Room ordering and presence run within a single server process.

```sh
cd backend
npm test
```

```sh
cd frontend
npm run lint
npm run build
```

The backend test uses WebSocket clients against the in-memory store and covers malformed input, presence, room isolation, reply validation, duplicate sends, history pagination, and reconnect catch-up.
