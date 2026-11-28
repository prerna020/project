import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

export interface Room {
  id: string;
  name: string;
  channels: string[];
}

export const roomIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const channelPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true },
  channels: { type: [String], required: true },
  members: { type: [String], default: [] },
  inviteCode: String,
  legacyInvite: Boolean,
});
schema.index({ members: 1 });
const Collection = mongoose.model("Workspace", schema);

function serialize({ _id, name, channels }: { _id: string; name: string; channels: string[] }): Room {
  return { id: _id, name, channels };
}

export async function createRoomStore(persistent: boolean) {
  if (persistent) await Collection.init();
  const local = new Map<string, Room & { members: Set<string>; inviteCode: string }>();
  return {
    async list(accountId: string): Promise<Room[]> {
      if (persistent) return (await Collection.find({ members: accountId }).sort({ name: 1, _id: 1 }).lean()).map(serialize);
      return [...local.values()].filter((room) => room.members.has(accountId))
        .map(({ id, name, channels }) => ({ id, name, channels })).sort((a, b) => a.name.localeCompare(b.name));
    },
    async create(name: string, accountId: string): Promise<Room> {
      const room = { id: randomUUID(), name, channels: ["general"] };
      const inviteCode = randomUUID();
      if (persistent) await Collection.create({ _id: room.id, name, channels: room.channels, members: [accountId], inviteCode });
      else local.set(room.id, { ...room, members: new Set([accountId]), inviteCode });
      return room;
    },
    async find(id: string, accountId: string): Promise<Room | null> {
      if (!persistent) {
        const row = local.get(id);
        return row?.members.has(accountId) ? { id, name: row.name, channels: row.channels } : null;
      }
      const row = await Collection.findOne({ _id: id, members: accountId }).lean();
      return row ? serialize(row) : null;
    },
    async addChannel(id: string, accountId: string, channel: string): Promise<Room | null> {
      if (!persistent) {
        const row = local.get(id);
        if (!row?.members.has(accountId)) return null;
        if (!row.channels.includes(channel)) row.channels.push(channel);
        return { id, name: row.name, channels: row.channels };
      }
      const row = await Collection.findOneAndUpdate({ _id: id, members: accountId },
        { $addToSet: { channels: channel } }, { returnDocument: "after" }).lean();
      return row ? serialize(row) : null;
    },
    async invite(id: string, accountId: string) {
      if (!persistent) {
        const row = local.get(id);
        return row?.members.has(accountId) ? row.inviteCode : null;
      }
      const filter = { _id: id, members: accountId };
      const row = await Collection.findOneAndUpdate(
        { ...filter, inviteCode: { $exists: false } },
        { $set: { inviteCode: randomUUID(), legacyInvite: true } },
        { returnDocument: "after" },
      ).lean() ?? await Collection.findOne(filter).lean();
      return row?.inviteCode ?? null;
    },
    async join(id: string, accountId: string, code: string): Promise<Room | null> {
      if (!persistent) {
        const row = local.get(id);
        if (!row || (row.inviteCode !== code && !row.members.has(accountId))) return null;
        row.members.add(accountId);
        return { id, name: row.name, channels: row.channels };
      }
      const legacy = code === id ? [{ inviteCode: { $exists: false } }, { legacyInvite: true }] : [];
      const row = await Collection.findOneAndUpdate({ _id: id, $or: [{ inviteCode: code }, { members: accountId }, ...legacy] },
        { $addToSet: { members: accountId } }, { returnDocument: "after" }).lean();
      return row ? serialize(row) : null;
    },
  };
}
