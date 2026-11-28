import { WebSocket, WebSocketServer } from "ws";
import { Types } from "mongoose";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import { createStore, type ChatMessage } from "./messageStore";
import { createAccountStore } from "./accountStore";
import { createRoomApi } from "./workspaceApi";
import { channelPattern, createRoomStore, roomIdPattern } from "./workspaceStore";

dotenv.config({ quiet: true });

interface Member {
  roomId: string;
  username: string;
  clientId: string;
  groupId: string;
  peerId: string;
  inCall: boolean;
}

const idPattern = /^[0-9a-f]{24}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function send(socket: WebSocket, event: object) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 1024 * 1024) {
    socket.close(1013, "Slow connection");
    return;
  }
  socket.send(JSON.stringify(event));
}

export async function startServer(port: number, uri?: string) {
  const store = await createStore(uri);
  const accounts = await createAccountStore(Boolean(uri));
  const roomStore = await createRoomStore(Boolean(uri));
  const rooms = new Map<string, Map<WebSocket, Member>>();
  const groupMembers = new Map<string, Map<WebSocket, Member>>();
  const socketSessions = new Map<WebSocket, { token: string; expiresAt: number }>();
  const api = createRoomApi(roomStore, accounts, (room) => {
    for (const socket of groupMembers.get(room.id)?.keys() ?? []) send(socket, { type: "room-updated", room });
  }, (token) => {
    for (const [socket, session] of socketSessions) {
      if (session.token === token) socket.close(4001, "Sign in again");
    }
  });
  const http = createServer(api);
  const server = new WebSocketServer({ server: http, maxPayload: 32 * 1024 });
  const roomTasks = new Map<string, Promise<void>>();
  const alive = new WeakSet<WebSocket>();

  function inRoom(roomId: string, task: () => Promise<void>) {
    const previous = roomTasks.get(roomId) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(task);
    roomTasks.set(roomId, current);
    return current.finally(() => {
      if (roomTasks.get(roomId) === current) roomTasks.delete(roomId);
    });
  }

  function broadcast(roomId: string, event: object) {
    for (const socket of rooms.get(roomId)?.keys() ?? []) send(socket, event);
  }

  function presence(groupId: string) {
    const members = groupMembers.get(groupId);
    const users = new Map<string, { id: string; username: string }>();
    for (const member of members?.values() ?? []) {
      users.set(member.clientId, { id: member.clientId, username: member.username });
    }
    for (const [socket, member] of members ?? []) {
      send(socket, { type: "presence", roomId: member.roomId, users: [...users.values()] });
    }
  }

  function voiceRoster(roomId: string) {
    const users = [...(rooms.get(roomId)?.values() ?? [])]
      .filter(({ inCall }) => inCall).map(({ peerId, username }) => ({ id: peerId, username }));
    broadcast(roomId, { type: "voice-roster", roomId, users });
  }

  const heartbeat = setInterval(() => {
    for (const socket of server.clients) {
      if (!alive.delete(socket)) {
        socket.terminate();
      } else if ((socketSessions.get(socket)?.expiresAt ?? Infinity) <= Date.now()) {
        socket.close(4001, "Sign in again");
      } else if (socket.readyState === WebSocket.OPEN) {
        socket.ping();
      }
    }
  }, 25_000);
  server.on("close", () => {
    clearInterval(heartbeat);
    http.close();
  });

  server.on("connection", (socket) => {
    const peerId = randomUUID();
    let member: Member | undefined;
    let queue = Promise.resolve();
    let queued = 0;
    let frames = 0;
    let windowStart = Date.now();

    function leave(nextGroupId?: string) {
      if (!member) return;
      const { roomId, groupId, inCall } = member;
      const room = rooms.get(roomId);
      room?.delete(socket);
      if (!room?.size) rooms.delete(roomId);
      const group = groupMembers.get(groupId);
      group?.delete(socket);
      if (!group?.size) groupMembers.delete(groupId);
      member = undefined;
      if (inCall) voiceRoster(roomId);
      if (groupId !== nextGroupId) presence(groupId);
    }

    function error(message: string, operation?: unknown, requestId?: string) {
      send(socket, { type: "error", message, operation, requestId });
    }

    async function handle(raw: string) {
      let event;
      try {
        event = JSON.parse(raw);
      } catch {
        return error("Invalid JSON.");
      }
      if (!event || typeof event !== "object" || Array.isArray(event)) return error("Invalid event.");

      const { type, roomId, requestId, before, replyId } = event;
      try {
        if (type === "join") {
          const token = typeof event.token === "string" ? event.token : "";
          const existingSession = socketSessions.get(socket);
          const session = await accounts.resolve(token);
          if (!session || (existingSession && existingSession.token !== token)) {
            socket.close(4001, "Sign in again");
            return;
          }
          if (socket.readyState !== WebSocket.OPEN) return;
          socketSessions.set(socket, { token, expiresAt: session.expiresAt });
          if (typeof roomId !== "string" || roomId.length > 80) return error("Invalid channel.", type);
          // Keep the existing key format so earlier room messages remain readable.
          const [namespace, groupId, channel, extra] = roomId.split("/");
          if (namespace !== "workspace" || !groupId || !roomIdPattern.test(groupId) ||
              !channel || !channelPattern.test(channel) || extra !== undefined) return error("Invalid channel.", type);
          const metadata = await roomStore.find(groupId, session.account.id);
          if (!metadata?.channels.includes(channel)) return error("This room or channel isn't available to your account.", type);
          const { username, id: clientId } = session.account;
          await inRoom(roomId, async () => {
            if (socket.readyState !== WebSocket.OPEN) return;
            const after = event.after;
            const catchUp = typeof after === "string" && idPattern.test(after) ? await store.since(roomId, after) : null;
            const history = catchUp === null ? await store.page(roomId) : { messages: catchUp };
            if (socket.readyState !== WebSocket.OPEN) return;
            leave(groupId);
            member = { roomId, username, clientId, groupId, peerId, inCall: false };
            const room = rooms.get(roomId) ?? new Map();
            room.set(socket, member);
            rooms.set(roomId, room);
            const group = groupMembers.get(groupId) ?? new Map();
            group.set(socket, member);
            groupMembers.set(groupId, group);
            send(socket, { type: "joined", roomId, peerId, room: metadata, reset: catchUp === null, ...history });
            presence(groupId);
            voiceRoster(roomId);
          });
          return;
        }

        const sender = member;
        if (!sender || sender.roomId !== roomId) return error("Join the room first.", type);
        if (type === "voice-join" || type === "voice-leave") {
          if (type === "voice-join" && !sender.inCall &&
              [...(rooms.get(roomId)?.values() ?? [])].filter(({ inCall }) => inCall).length >= 6) {
            return error("This call already has six participants.", type);
          }
          sender.inCall = type === "voice-join";
          voiceRoster(roomId);
          return;
        }
        if (type === "voice-signal") {
          const { to, description, candidate } = event;
          if (!sender.inCall || typeof to !== "string" || to === peerId) return;
          const validDescription = (description?.type === "offer" || description?.type === "answer") &&
            typeof description.sdp === "string" && description.sdp.length <= 16_000;
          const validCandidate = typeof candidate?.candidate === "string" && candidate.candidate.length <= 2048 &&
            (typeof candidate.sdpMid === "string" || candidate.sdpMid === null) &&
            (Number.isInteger(candidate.sdpMLineIndex) || candidate.sdpMLineIndex === null);
          if (validDescription === validCandidate) return;
          for (const [recipient, target] of rooms.get(roomId) ?? []) {
            if (target.peerId === to && target.inCall) {
              send(recipient, {
                type, roomId, from: peerId,
                ...(validDescription ? { description: { type: description.type, sdp: description.sdp } }
                  : { candidate: { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex } }),
              });
              break;
            }
          }
          return;
        }
        if (type === "history") {
          if (typeof before !== "string" || !idPattern.test(before)) return error("Invalid history cursor.", type);
          const history = await store.page(sender.roomId, before);
          send(socket, { type: "history", roomId, ...history });
          return;
        }

        if (type !== "send") return error("Unknown event.");
        const message = typeof event.message === "string" ? event.message.trim() : "";
        if (typeof requestId !== "string" || !uuidPattern.test(requestId)) return error("Invalid message ID.", type);
        if (!message || message.length > 2000) return error("Messages must contain 1 to 2,000 characters.", type, requestId);
        if (replyId !== undefined && (typeof replyId !== "string" || !idPattern.test(replyId))) {
          return error("Invalid reply target.", type, requestId);
        }

        await inRoom(sender.roomId, async () => {
          const existing = await store.findRequest(sender.roomId, sender.clientId, requestId);
          if (existing) {
            send(socket, { type: "message", roomId, message: existing });
            return;
          }
          const target = replyId ? await store.find(sender.roomId, replyId) : null;
          if (replyId && !target) return error("The original message is unavailable.", type, requestId);

          const saved: ChatMessage = {
            roomId: sender.roomId, clientId: sender.clientId, username: sender.username,
            id: new Types.ObjectId().toString(), requestId, message,
            timestamp: new Date().toISOString(),
            reply: target ? { id: target.id, username: target.username, message: target.message.slice(0, 240) } : undefined,
          };
          await store.insert(saved);
          broadcast(sender.roomId, { type: "message", roomId, message: saved });
        });
      } catch (cause) {
        console.error("Chat operation failed", typeof type === "string" ? type : "unknown", cause instanceof Error ? cause.name : "unknown");
        error("The server could not complete that action. Please retry.", type, typeof requestId === "string" ? requestId : undefined);
      }
    }

    alive.add(socket);
    socket.on("pong", () => alive.add(socket));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      socketSessions.delete(socket);
      leave();
    });
    socket.on("message", (raw, binary) => {
      if (Date.now() - windowStart >= 10_000) {
        windowStart = Date.now();
        frames = 0;
      }
      if (binary || ++frames > 160 || queued >= 40) {
        socket.close(1008, "Message limits exceeded");
        return;
      }
      queued++;
      queue = queue.then(async () => {
        if (socket.readyState === WebSocket.OPEN) await handle(raw.toString());
      }).finally(() => { queued--; });
    });
  });
  http.listen(port);
  return server;
}

if (require.main === module) {
  const uri = process.argv.includes("--memory") ? undefined : process.env.MONGODB_URI;
  const port = Number(process.env.PORT || 8080);
  startServer(port, uri).then((server) => {
    server.on("listening", () => console.log("Nexus listening on port %d (%s storage)", port, uri ? "MongoDB" : "in-memory"));
    server.on("error", (error) => {
      if ("code" in error && error.code === "EADDRINUSE") {
        console.error("Could not start Nexus: port %d is in use. Stop the old backend before running this one.", port);
      } else {
        console.error("Could not start Nexus:", error.message);
      }
      process.exit(1);
    });
  }).catch((error) => {
    console.error("Could not start Nexus:", error.message);
    if (uri) console.error("For local chat without MongoDB, run npm run dev:memory.");
    process.exit(1);
  });
}
