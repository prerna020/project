import type { IncomingMessage, ServerResponse } from "node:http";
import type { createAccountStore } from "./accountStore";
import { channelPattern, roomIdPattern, type createRoomStore, type Room } from "./workspaceStore";

class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
    throw new RequestError(415, "Send a JSON request.");
  }
  let raw = "";
  request.setEncoding("utf8");
  for await (const chunk of request) {
    raw += chunk.toString();
    if (Buffer.byteLength(raw) > 4096) throw new RequestError(413, "Request is too large.");
  }
  try {
    const body = JSON.parse(raw) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new RequestError(400, "Invalid JSON.");
  }
}

export function createRoomApi(
  rooms: Awaited<ReturnType<typeof createRoomStore>>,
  accounts: Awaited<ReturnType<typeof createAccountStore>>,
  onChange: (room: Room) => void,
  onLogout: (token: string) => void,
) {
  let inFlight = 0;
  const attempts = new Map<string, number[]>();

  return async function roomApi(request: IncomingMessage, response: ServerResponse) {
    function reply(status: number, body?: object) {
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      response.end(body ? JSON.stringify(body) : undefined);
    }

    const path = (request.url ?? "").split("?")[0] ?? "";
    const sessionPath = path === "/api/session";
    const match = /^\/api\/rooms(?:\/([^/]+)(?:\/(channels|invite|join))?)?$/.exec(path);
    if (!sessionPath && !match) return reply(404, { error: "Unknown endpoint." });
    if (request.method === "OPTIONS") return reply(204);

    try {
      if (sessionPath && request.method === "POST") {
        const { username, password, mode } = await readJson(request);
        if (typeof username !== "string" || !/^[a-zA-Z0-9_.-]{2,32}$/.test(username.trim()) ||
            typeof password !== "string" || password.length < 8 || password.length > 128 ||
            (mode !== "register" && mode !== "login")) {
          return reply(400, { error: "Use a 2–32 character username and an 8–128 character password." });
        }

        const ip = request.socket.remoteAddress ?? "";
        const now = Date.now();
        const previous = (attempts.get(ip) ?? []).filter((at) => now - at < 60_000);
        if (previous.length >= 15 || inFlight >= 8) return reply(429, { error: "Too many attempts. Wait a minute and try again." });
        if (attempts.size >= 1000) {
          for (const [address, times] of attempts) {
            if (now - (times.at(-1) ?? 0) >= 60_000) attempts.delete(address);
          }
          if (attempts.size >= 1000 && !attempts.has(ip)) return reply(429, { error: "Try again in a minute." });
        }
        attempts.set(ip, [...previous, now]);
        inFlight++;
        try {
          const account = await accounts.authenticate(username.trim(), password, mode === "register");
          if (!account) return reply(mode === "register" ? 409 : 401, { error: mode === "register" ? "That username is already taken." : "Username or password is incorrect." });
          return reply(mode === "register" ? 201 : 200, await accounts.issue(account));
        } finally {
          inFlight--;
        }
      }

      const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization ?? "")?.[1];
      const session = await accounts.resolve(token);
      if (!session || !token) return reply(401, { error: "Sign in to continue." });
      const account = session.account;
      if (sessionPath) {
        if (request.method === "GET") return reply(200, { account });
        if (request.method === "DELETE") {
          await accounts.revoke(token);
          onLogout(token);
          return reply(204);
        }
        return reply(405, { error: "Method not allowed." });
      }

      const [, roomId, action] = match!;
      if (roomId && !roomIdPattern.test(roomId)) return reply(404, { error: "Room not found." });
      if (request.method === "GET") {
        if (!roomId) return reply(200, await rooms.list(account.id));
        if (action === "invite") {
          const code = await rooms.invite(roomId, account.id);
          return code ? reply(200, { code }) : reply(404, { error: "Room not found." });
        }
        if (!action) {
          const room = await rooms.find(roomId, account.id);
          return room ? reply(200, room) : reply(404, { error: "Room not found." });
        }
      }
      if (request.method !== "POST") return reply(405, { error: "Method not allowed." });
      const body = await readJson(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!roomId) {
        if (!name || name.length > 50 || /[\u0000-\u001f\u007f]/.test(name)) {
          return reply(400, { error: "Enter a room name between 1 and 50 characters." });
        }
        return reply(201, await rooms.create(name, account.id));
      }
      if (action === "join") {
        const code = typeof body.code === "string" ? body.code : "";
        const room = roomIdPattern.test(code) ? await rooms.join(roomId, account.id, code) : null;
        return room ? reply(200, room) : reply(404, { error: "This room invite is invalid." });
      }
      if (action !== "channels") return reply(405, { error: "Method not allowed." });
      const channel = name.toLowerCase();
      if (channel.length > 32 || !channelPattern.test(channel)) {
        return reply(400, { error: "Use up to 32 letters, numbers, or hyphens." });
      }
      const room = await rooms.addChannel(roomId, account.id, channel);
      if (!room) return reply(404, { error: "Room not found." });
      onChange(room);
      return reply(200, room);
    } catch (error) {
      if (error instanceof RequestError) return reply(error.status, { error: error.message });
      return reply(503, { error: "The room service is unavailable. Try again." });
    }
  };
}
