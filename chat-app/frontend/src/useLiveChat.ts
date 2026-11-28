import { useCallback, useEffect, useRef, useState } from "react";
import { newId, socketUrl, type Member, type Message, type Profile, type Reply, type VoiceEvent, type VoiceRequest, type Room } from "./chatTypes";

interface RoomState {
  messages: Message[];
  users: Member[];
  hasMore: boolean;
  loadingHistory: boolean;
}
type ServerEvent =
  | { type: "joined"; roomId: string; peerId: string; room: Room; messages: Message[]; reset: boolean; hasMore?: boolean }
  | { type: "history"; roomId: string; messages: Message[]; hasMore: boolean }
  | { type: "presence"; roomId: string; users: Member[] }
  | { type: "message"; roomId: string; message: Message }
  | { type: "room-updated"; room: Room }
  | (VoiceEvent & { roomId: string })
  | { type: "error"; message: string; operation?: string; requestId?: string };
type SendEvent = { type: "send"; roomId: string; requestId: string; message: string; replyId?: string };
interface Pending {
  event: SendEvent;
  message: Message;
}

const emptyRoom: RoomState = { messages: [], users: [], hasMore: false, loadingHistory: false };

function mergeMessages(current: Message[], incoming: Message[]) {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function useLiveChat(profile: Profile, token: string, roomId: string, onRoomUpdate: (room: Room) => void, onExpired: () => void) {
  const [rooms, setRooms] = useState<Record<string, RoomState>>({});
  const [pending, setPending] = useState<Pending[]>([]);
  const [readyRoom, setReadyRoom] = useState("");
  const [phase, setPhase] = useState<"Connecting" | "Reconnecting" | "Online">("Connecting");
  const [error, setError] = useState("");
  const [peerId, setPeerId] = useState("");
  const [voiceRoster, setVoiceRoster] = useState<{ roomId: string; users: Member[] }>();
  const voiceListeners = useRef(new Set<(event: VoiceEvent) => void>());
  const cache = useRef(new Map<string, RoomState>());
  const outbox = useRef(new Map<string, Pending>());
  const transport = useRef<WebSocket | null>(null);
  const desiredRoom = useRef(roomId);
  const joiningRoom = useRef("");
  const requestedRoom = useRef("");
  const joinTimer = useRef<number>(undefined);

  function publishPending() {
    setPending([...outbox.current.values()]);
  }

  function updateRoom(id: string, update: (previous: RoomState) => RoomState) {
    const next = update(cache.current.get(id) ?? emptyRoom);
    cache.current.set(id, next);
    setRooms((previous) => ({ ...previous, [id]: next }));
  }

  const transmit = useCallback((event: object) => {
    const socket = transport.current;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(event));
    return true;
  }, []);

  const join = useCallback((id: string) => {
    if (joiningRoom.current) return;
    const after = cache.current.get(id)?.messages.at(-1)?.id;
    if (transmit({ type: "join", roomId: id, token, after })) {
      joiningRoom.current = id;
      window.clearTimeout(joinTimer.current);
      const socket = transport.current;
      joinTimer.current = window.setTimeout(() => socket?.close(), 12_000);
    }
  }, [token, transmit]);

  useEffect(() => {
    desiredRoom.current = roomId;
    const socket = transport.current;
    if (socket?.readyState === WebSocket.OPEN && requestedRoom.current !== roomId) join(roomId);
  }, [roomId, join]);

  useEffect(() => {
    let retryTimer: number;
    let connectionTimer: number;
    let attempt = 0;
    let stopped = false;

    function connect() {
      if (stopped) return;
      let socket: WebSocket;
      try {
        socket = new WebSocket(socketUrl());
      } catch {
        setError("The live server address is invalid.");
        return;
      }
      transport.current = socket;

      function watchConnection() {
        window.clearTimeout(connectionTimer);
        connectionTimer = window.setTimeout(() => socket.close(), 12_000);
      }
      watchConnection();

      socket.onopen = () => {
        join(desiredRoom.current);
      };

      socket.onmessage = ({ data }) => {
        if (stopped || socket !== transport.current) return;
        let event: ServerEvent;
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }
        if (!event || typeof event !== "object") return;

        switch (event.type) {
          case "joined": {
            window.clearTimeout(connectionTimer);
            window.clearTimeout(joinTimer.current);
            joiningRoom.current = "";
            requestedRoom.current = event.roomId;
            updateRoom(event.roomId, (previous) => ({
              ...previous,
              messages: mergeMessages(event.reset ? [] : previous.messages, event.messages),
              hasMore: event.hasMore ?? previous.hasMore,
              loadingHistory: false,
            }));
            if (event.roomId !== desiredRoom.current) {
              join(desiredRoom.current);
              return;
            }
            attempt = 0;
            setError("");
            setReadyRoom(event.roomId);
            setPeerId(event.peerId);
            onRoomUpdate(event.room);
            setPhase("Online");
            let acknowledged = false;
            for (const message of event.messages) {
              if (message.clientId === profile.id && message.requestId && outbox.current.delete(message.requestId)) acknowledged = true;
            }
            if (acknowledged) publishPending();
            for (const entry of outbox.current.values()) {
              if (entry.event.roomId === event.roomId && entry.message.delivery === "pending") transmit(entry.event);
            }
            break;
          }
          case "history":
            updateRoom(event.roomId, (previous) => ({
              ...previous, messages: mergeMessages(previous.messages, event.messages),
              hasMore: event.hasMore, loadingHistory: false,
            }));
            break;
          case "presence":
            updateRoom(event.roomId, (previous) => ({ ...previous, users: event.users }));
            break;
          case "room-updated":
            onRoomUpdate(event.room);
            break;
          case "voice-roster":
          case "voice-signal":
            if (event.roomId !== desiredRoom.current || event.roomId !== requestedRoom.current) break;
            if (event.type === "voice-roster") setVoiceRoster({ roomId: event.roomId, users: event.users });
            for (const listener of voiceListeners.current) listener(event);
            break;
          case "voice-reset":
            break;
          case "message": {
            const { message } = event;
            if (message.clientId === profile.id && message.requestId && outbox.current.delete(message.requestId)) publishPending();
            updateRoom(event.roomId, (previous) => {
              // A replay acknowledgement can refer to a message older than the loaded window.
              if (previous.hasMore && previous.messages[0] && message.id < previous.messages[0].id) return previous;
              return { ...previous, messages: mergeMessages(previous.messages, [message]) };
            });
            break;
          }
          case "error": {
            const entry = event.requestId && outbox.current.get(event.requestId);
            if (entry) {
              entry.message = { ...entry.message, delivery: "failed" };
              publishPending();
            }
            if (event.operation === "history") {
              updateRoom(requestedRoom.current, (previous) => ({ ...previous, loadingHistory: false }));
            }
            if (event.operation === "join") socket.close();
            if (event.operation === "voice-join") {
              for (const listener of voiceListeners.current) listener({ type: "voice-reset", message: event.message });
              break;
            }
            setError(event.message);
            break;
          }
        }
      };

      socket.onclose = ({ code }) => {
        if (stopped || socket !== transport.current) return;
        window.clearTimeout(connectionTimer);
        window.clearTimeout(joinTimer.current);
        transport.current = null;
        joiningRoom.current = "";
        requestedRoom.current = "";
        setReadyRoom("");
        setVoiceRoster(undefined);
        for (const listener of voiceListeners.current) listener({ type: "voice-reset", message: "Connection lost. Rejoin the call when you’re back online." });
        if (code === 4001) {
          onExpired();
          return;
        }
        setPhase("Reconnecting");
        const delay = Math.min(8000, 500 * 2 ** Math.min(attempt++, 4));
        retryTimer = window.setTimeout(connect, delay + Math.random() * 300);
      };
    }

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      window.clearTimeout(connectionTimer);
      window.clearTimeout(joinTimer.current);
      transport.current?.close();
      transport.current = null;
      joiningRoom.current = "";
      requestedRoom.current = "";
    };
  }, [profile, join, onExpired, onRoomUpdate, transmit]);

  const room = Object.hasOwn(rooms, roomId) ? rooms[roomId] : emptyRoom;
  const connected = readyRoom === roomId && phase === "Online";

  function canSendToRoom() {
    return connected && requestedRoom.current === roomId && !joiningRoom.current;
  }

  function send(message: string, reply?: Reply) {
    if ([...outbox.current.values()].filter((entry) => entry.event.roomId === roomId).length >= 12) {
      setError("Send or retry the pending messages before adding more.");
      return false;
    }
    const requestId = newId();
    const event: SendEvent = { type: "send", roomId, requestId, message, replyId: reply?.id };
    outbox.current.set(requestId, {
      event,
      message: {
        id: requestId, requestId, clientId: profile.id, username: profile.username,
        message, reply, timestamp: new Date().toISOString(), delivery: "pending",
      },
    });
    setError("");
    publishPending();
    if (canSendToRoom()) transmit(event);
    return true;
  }

  function retry(requestId: string) {
    const entry = outbox.current.get(requestId);
    if (!entry || entry.event.roomId !== roomId) return;
    entry.message = { ...entry.message, delivery: "pending" };
    setError("");
    publishPending();
    if (canSendToRoom()) transmit(entry.event);
  }

  function discard(requestId: string) {
    if (outbox.current.delete(requestId)) {
      publishPending();
      setError("");
    }
  }

  function loadOlder() {
    const before = cache.current.get(roomId)?.messages[0]?.id;
    if (!canSendToRoom() || !before || room.loadingHistory) return;
    if (transmit({ type: "history", roomId, before })) {
      updateRoom(roomId, (previous) => ({ ...previous, loadingHistory: true }));
    }
  }

  const sendVoice = useCallback((event: VoiceRequest) => {
    if (requestedRoom.current !== roomId || joiningRoom.current) return false;
    return transmit({ ...event, roomId });
  }, [roomId, transmit]);

  const subscribeVoice = useCallback((listener: (event: VoiceEvent) => void) => {
    const listeners = voiceListeners.current;
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  return {
    messages: [...room.messages, ...pending.filter((entry) => entry.event.roomId === roomId).map((entry) => entry.message)],
    users: connected ? room.users : [],
    status: connected ? "Online" : phase === "Online" ? "Connecting" : phase,
    connected, hasMore: room.hasMore, loadingHistory: room.loadingHistory,
    error, send, retry, discard, loadOlder,
    voice: { peerId: connected ? peerId : "", users: connected && voiceRoster?.roomId === roomId ? voiceRoster.users : [], send: sendVoice, subscribe: subscribeVoice },
  };
}
