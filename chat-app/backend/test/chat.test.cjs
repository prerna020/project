const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { test } = require("node:test");
const { WebSocket } = require("ws");
const { startServer } = require("../dist/index");

async function connect(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  const inbox = [];
  socket.on("message", (raw) => inbox.push(JSON.parse(raw.toString())));
  await once(socket, "open");
  return {
    socket,
    received(type) { return inbox.some((event) => event.type === type); },
    send(event) { socket.send(JSON.stringify(event)); },
    async take(type, match = () => true) {
      for (let attempt = 0; attempt < 200; attempt++) {
        const index = inbox.findIndex((item) => item.type === type && match(item));
        if (index !== -1) return inbox.splice(index, 1)[0];
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.fail(`No matching ${type} event arrived`);
    },
  };
}

function directory(port) {
  const password = "directory-test-pass";
  async function request(path, token, body, method = body ? "POST" : "GET") {
    return fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
    });
  }
  async function call(path, token, body) {
    const response = await request(path, token, body);
    assert.ok(response.ok, `Request to ${path} returned ${response.status}`);
    return response.json();
  }
  return {
    request, call,
    authenticate: (username, mode = "register") => call("/session", undefined, { mode, username, password }),
    async invite(room, creator, recipient) {
      const { code } = await call(`/rooms/${room.id}/invite`, creator.token);
      return call(`/rooms/${room.id}/join`, recipient.token, { code });
    },
  };
}

const channelKey = (room, channel = "general") => `workspace/${room.id}/${channel}`;

test("chat keeps room history ordered, deduplicates retries, and catches up reconnecting clients", async () => {
  const server = await startServer(0);
  const clients = [];
  try {
    if (!server.address()) await once(server, "listening");
    const { port } = server.address();
    const api = directory(port);
    const aliceAccount = await api.authenticate("Alice");
    const bobAccount = await api.authenticate("Bob");
    const room = await api.call("/rooms", aliceAccount.token, { name: "Atlas" });
    await api.invite(room, aliceAccount, bobAccount);
    await api.call(`/rooms/${room.id}/channels`, bobAccount.token, { name: "design" });
    async function client() {
      const result = await connect(port);
      clients.push(result);
      return result;
    }
    const alice = await client();
    const bob = await client();
    const other = await client();
    const atlas = channelKey(room);
    const design = channelKey(room, "design");
    const joinAlice = { type: "join", roomId: atlas, token: aliceAccount.token };
    const joinBob = { type: "join", roomId: atlas, token: bobAccount.token };

    alice.socket.send("{");
    assert.equal((await alice.take("error")).message, "Invalid JSON.");
    alice.send(joinAlice);
    assert.deepEqual((await alice.take("joined")).messages, []);
    bob.send(joinBob);
    await bob.take("joined");
    await alice.take("presence", (event) => event.users.length === 2);
    other.send({ ...joinBob, roomId: design });
    await other.take("joined");

    function send(client, message, replyId, roomId = atlas) {
      const requestId = randomUUID();
      client.send({ type: "send", roomId, requestId, message, replyId });
      return requestId;
    }

    const requestId = send(alice, "Kickoff");
    const original = (await alice.take("message", (event) => event.message.requestId === requestId)).message;
    await bob.take("message", (event) => event.message.id === original.id);
    alice.send({ type: "send", roomId: atlas, requestId, message: "Duplicate attempt" });
    const replay = (await alice.take("message", (event) => event.message.requestId === requestId)).message;
    assert.equal(replay.id, original.id);
    assert.equal(replay.message, "Kickoff");

    const crossRoomReply = send(other, "Wrong room", original.id, design);
    assert.match((await other.take("error", (event) => event.requestId === crossRoomReply)).message, /unavailable/);
    assert.equal(other.received("message"), false);
    const replyId = send(bob, "I’ll take notes", original.id);
    const reply = (await bob.take("message", (event) => event.message.requestId === replyId)).message;
    assert.equal(reply.reply.id, original.id);
    assert.equal(reply.reply.message, "Kickoff");

    const closed = once(alice.socket, "close");
    alice.socket.close();
    await closed;
    await bob.take("presence", (event) => event.users.length === 1);
    let last;
    for (let index = 0; index < 43; index++) {
      const id = send(bob, `Update ${index}`);
      last = (await bob.take("message", (event) => event.message.requestId === id)).message;
    }

    const reconnect = await client();
    reconnect.send({ ...joinAlice, after: reply.id });
    const catchUp = await reconnect.take("joined");
    assert.equal(catchUp.reset, false);
    assert.equal(catchUp.messages.length, 43);
    assert.equal(catchUp.messages[0].message, "Update 0");
    assert.equal(catchUp.messages.at(-1).id, last.id);

    other.send(joinBob);
    const snapshot = await other.take("joined");
    assert.equal(snapshot.reset, true);
    assert.equal(snapshot.messages.length, 40);
    assert.equal(snapshot.hasMore, true);
    other.send({ type: "history", roomId: atlas, before: snapshot.messages[0].id });
    const older = await other.take("history");
    assert.equal(older.hasMore, false);
    assert.deepEqual(older.messages.map(({ message }) => message), ["Kickoff", "I’ll take notes", "Update 0", "Update 1", "Update 2"]);
  } finally {
    for (const { socket } of clients) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("account membership, channel creation, presence and voice are scoped to rooms", async () => {
  const server = await startServer(0);
  const clients = [];
  try {
    if (!server.address()) await once(server, "listening");
    const { port } = server.address();
    const api = directory(port);
    const aliceAccount = await api.authenticate("Alex");
    const bobAccount = await api.authenticate("Bob");
    const guestAccount = await api.authenticate("Guest");
    async function client(account) {
      const result = await connect(port);
      result.join = (roomId) => {
        result.send({ type: "join", roomId, token: account.token, username: "Ignored identity" });
        return result.take("joined", (event) => event.roomId === roomId);
      };
      clients.push(result);
      return result;
    }

    const lab = await api.call("/rooms", aliceAccount.token, { name: "Neighborhood Lab" });
    const second = await api.call("/rooms", aliceAccount.token, { name: "Studio North" });
    const outside = await api.call("/rooms", guestAccount.token, { name: "Different room" });
    const alexOnAnotherDevice = await api.authenticate("alex", "login");
    assert.equal(aliceAccount.account.id, alexOnAnotherDevice.account.id);
    assert.equal((await api.request("/rooms")).status, 401);
    assert.deepEqual((await api.call("/rooms", alexOnAnotherDevice.token)).map(({ id }) => id), [lab.id, second.id]);
    assert.deepEqual(await api.call("/rooms", bobAccount.token), []);
    assert.equal((await api.request(`/rooms/${lab.id}/channels`, bobAccount.token, { name: "unauthorized" })).status, 404);
    assert.equal((await api.request(`/rooms/${lab.id}/join`, bobAccount.token, { code: lab.id })).status, 404);
    const room = channelKey(lab);
    const outsideRoom = channelKey(outside);
    const updates = channelKey(lab, "updates");
    const alice = await client(aliceAccount);
    const bob = await client(bobAccount);
    const guest = await client(guestAccount);
    bob.send({ type: "join", roomId: room, token: bobAccount.token });
    assert.equal((await bob.take("error")).operation, "join");
    await api.invite(lab, aliceAccount, bobAccount);
    assert.deepEqual((await api.call("/rooms", bobAccount.token)).map(({ id }) => id), [lab.id]);
    const aliceJoin = await alice.join(room);
    assert.equal(aliceJoin.room.name, lab.name);
    assert.deepEqual((await alice.take("presence")).users.map(({ username }) => username), ["Alex"]);
    const updatedRoom = await api.call(`/rooms/${lab.id}/channels`, bobAccount.token, { name: "updates" });
    assert.deepEqual(updatedRoom.channels, ["general", "updates"]);
    assert.deepEqual((await alice.take("room-updated")).room.channels, ["general", "updates"]);
    await bob.join(updates);
    await guest.join(outsideRoom);
    await alice.take("presence", (event) => event.users.length === 2);
    assert.deepEqual((await guest.take("presence")).users.map(({ username }) => username), ["Guest"]);

    const bobVoice = await bob.join(room);
    const guestVoice = await guest.join(outsideRoom);
    alice.send({ type: "voice-join", roomId: room });
    await alice.take("voice-roster", ({ users }) => users.length === 1);
    bob.send({ type: "voice-join", roomId: room });
    guest.send({ type: "voice-join", roomId: outsideRoom });
    assert.equal((await alice.take("voice-roster", ({ users }) => users.length === 2)).users.length, 2);
    await guest.take("voice-roster", ({ users }) => users.length === 1);

    const description = { type: "offer", sdp: "test-offer" };
    alice.send({ type: "voice-signal", roomId: room, to: guestVoice.peerId, description });
    alice.send({ type: "voice-signal", roomId: room, to: bobVoice.peerId, description });
    const signal = await bob.take("voice-signal");
    assert.equal(signal.from, aliceJoin.peerId);
    assert.deepEqual(signal.description, description);
    assert.equal(guest.received("voice-signal"), false);

    await bob.join(updates);
    await alice.take("voice-roster", ({ users }) => users.length === 1 && users[0].id === aliceJoin.peerId);
    await api.invite(outside, guestAccount, bobAccount);
    await bob.join(outsideRoom);
    await alice.take("presence", ({ users }) => users.length === 1 && users[0].username === "Alex");
    await guest.take("presence", ({ users }) => users.length === 2);
    bob.send({ type: "join", roomId: channelKey(lab, "missing"), token: bobAccount.token });
    assert.equal((await bob.take("error")).operation, "join");
    for (let index = 0; index < 32; index++) {
      await api.call(`/rooms/${second.id}/channels`, aliceAccount.token, { name: `channel-${index}` });
    }
    assert.equal((await api.call(`/rooms/${second.id}`, alexOnAnotherDevice.token)).channels.length, 33);
    const signedOut = once(bob.socket, "close");
    assert.equal((await api.request("/session", bobAccount.token, undefined, "DELETE")).status, 204);
    assert.equal((await signedOut)[0], 4001);
  } finally {
    for (const { socket } of clients) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
  }
});
