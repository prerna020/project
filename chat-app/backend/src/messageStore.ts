import mongoose from "mongoose";

export interface Reply {
  id: string;
  username: string;
  message: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  clientId?: string | undefined;
  requestId?: string | undefined;
  username: string;
  message: string;
  timestamp: string;
  reply?: Reply | undefined;
}

export interface MessageStore {
  page(roomId: string, before?: string): Promise<{ messages: ChatMessage[]; hasMore: boolean }>;
  since(roomId: string, after: string): Promise<ChatMessage[] | null>;
  find(roomId: string, id: string): Promise<ChatMessage | null>;
  findRequest(roomId: string, clientId: string, requestId: string): Promise<ChatMessage | null>;
  insert(message: ChatMessage): Promise<void>;
}

const PAGE_SIZE = 40;
const CATCH_UP_LIMIT = 160;
const schema = new mongoose.Schema({
  roomId: { type: String, required: true },
  clientId: String,
  requestId: String,
  username: { type: String, required: true },
  message: { type: String, required: true },
  timestamp: { type: String, required: true },
  reply: { type: new mongoose.Schema({ id: String, username: String, message: String }, { _id: false }) },
});
schema.index({ roomId: 1, _id: -1 });
schema.index({ roomId: 1, clientId: 1, requestId: 1 }, {
  unique: true,
  partialFilterExpression: { requestId: { $exists: true } },
});
const Collection = mongoose.model("Message", schema);

export async function createStore(uri?: string): Promise<MessageStore> {
  if (!uri) {
    const rooms = new Map<string, ChatMessage[]>();
    return {
      async page(roomId, before) {
        const rows = rooms.get(roomId) ?? [];
        const end = before ? rows.findIndex((message) => message.id === before) : rows.length;
        if (end < 0) return { messages: [], hasMore: false };
        return { messages: rows.slice(Math.max(0, end - PAGE_SIZE), end), hasMore: end > PAGE_SIZE };
      },
      async find(roomId, id) {
        return rooms.get(roomId)?.find((message) => message.id === id) ?? null;
      },
      async since(roomId, after) {
        const rows = rooms.get(roomId) ?? [];
        const cursor = rows.findIndex((message) => message.id === after);
        return cursor < 0 || rows.length - cursor - 1 > CATCH_UP_LIMIT ? null : rows.slice(cursor + 1);
      },
      async findRequest(roomId, clientId, requestId) {
        return rooms.get(roomId)?.find((message) => message.clientId === clientId && message.requestId === requestId) ?? null;
      },
      async insert(message) {
        let room = rooms.get(message.roomId);
        if (!room) {
          room = [];
          rooms.set(message.roomId, room);
        }
        room.push(message);
      },
    };
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await Collection.init();

  function serialize(row: mongoose.InferSchemaType<typeof schema> & { _id: mongoose.Types.ObjectId }): ChatMessage {
    const { _id, roomId, clientId, requestId, username, message, timestamp, reply } = row;
    return {
      id: _id.toString(), roomId, clientId: clientId ?? undefined, requestId: requestId ?? undefined,
      username, message, timestamp,
      reply: reply?.id && reply.username && reply.message
        ? { id: reply.id, username: reply.username, message: reply.message }
        : undefined,
    };
  }

  return {
    async page(roomId, before) {
      const filter = before ? { roomId, _id: { $lt: before } } : { roomId };
      const rows = await Collection.find(filter).sort({ _id: -1 }).limit(PAGE_SIZE + 1).lean();
      return { messages: rows.slice(0, PAGE_SIZE).reverse().map(serialize), hasMore: rows.length > PAGE_SIZE };
    },
    async find(roomId, id) {
      const row = await Collection.findOne({ roomId, _id: id }).lean();
      return row ? serialize(row) : null;
    },
    async since(roomId, after) {
      if (!await Collection.exists({ roomId, _id: after })) return null;
      const rows = await Collection.find({ roomId, _id: { $gt: after } })
        .sort({ _id: 1 }).limit(CATCH_UP_LIMIT + 1).lean();
      return rows.length > CATCH_UP_LIMIT ? null : rows.map(serialize);
    },
    async findRequest(roomId, clientId, requestId) {
      const row = await Collection.findOne({ roomId, clientId, requestId }).lean();
      return row ? serialize(row) : null;
    },
    async insert({ id, clientId, requestId, reply, ...message }) {
      await Collection.create({
        _id: id, ...message,
        ...(clientId && { clientId }),
        ...(requestId && { requestId }),
        ...(reply && { reply }),
      });
    },
  };
}
