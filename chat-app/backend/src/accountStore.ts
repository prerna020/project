import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import mongoose from "mongoose";

const deriveKey = promisify(scrypt);
const tokenPattern = /^[0-9a-f]{64}$/;
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;

export interface Account {
  id: string;
  username: string;
}

interface Credentials extends Account {
  salt: string;
  digest: string;
}

const accountsSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  username: { type: String, required: true },
  normalized: { type: String, required: true, unique: true },
  salt: { type: String, required: true },
  digest: { type: String, required: true },
});
const sessionsSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  accountId: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});
const Accounts = mongoose.model("Account", accountsSchema);
const Sessions = mongoose.model("AccountSession", sessionsSchema);

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function createAccountStore(persistent: boolean) {
  if (persistent) await Promise.all([Accounts.init(), Sessions.init()]);
  const accounts = new Map<string, Credentials>();
  const byId = new Map<string, Account>();
  const sessions = new Map<string, { accountId: string; expiresAt: Date }>();

  async function authenticate(username: string, password: string, register: boolean): Promise<Account | null> {
    const normalized = username.toLowerCase();
    if (register) {
      const salt = randomBytes(16).toString("hex");
      const digest = (await deriveKey(password, salt, 64) as Buffer).toString("hex");
      const account = { id: randomUUID(), username };
      if (persistent) {
        try {
          await Accounts.create({ _id: account.id, username, normalized, salt, digest });
        } catch (error) {
          if ((error as { code?: number }).code === 11000) return null;
          throw error;
        }
      } else {
        if (accounts.has(normalized)) return null;
        accounts.set(normalized, { ...account, salt, digest });
        byId.set(account.id, account);
      }
      return account;
    }

    const stored = persistent ? await Accounts.findOne({ normalized }).lean() : null;
    const found = stored
      ? { id: stored._id, username: stored.username, salt: stored.salt, digest: stored.digest }
      : accounts.get(normalized);
    const result = await deriveKey(password, found?.salt ?? "0".repeat(32), 64) as Buffer;
    if (!found || !timingSafeEqual(result, Buffer.from(found.digest, "hex"))) return null;
    return { id: found.id, username: found.username };
  }

  return {
    authenticate,
    async issue(account: Account) {
      const token = randomBytes(32).toString("hex");
      const hashed = hashToken(token);
      const expiresAt = new Date(Date.now() + SESSION_TTL);
      if (persistent) await Sessions.create({ _id: hashed, accountId: account.id, expiresAt });
      else {
        for (const [id, session] of sessions) {
          if (session.expiresAt <= new Date()) sessions.delete(id);
        }
        sessions.set(hashed, { accountId: account.id, expiresAt });
      }
      return { token, account };
    },
    async resolve(token: unknown) {
      if (typeof token !== "string" || !tokenPattern.test(token)) return null;
      const hashed = hashToken(token);
      const record = persistent ? await Sessions.findById(hashed).lean() : sessions.get(hashed);
      if (!record || record.expiresAt.getTime() <= Date.now()) return null;
      const stored = persistent ? await Accounts.findById(record.accountId).lean() : null;
      const account = stored ? { id: stored._id, username: stored.username } : byId.get(record.accountId);
      return account ? { account, expiresAt: record.expiresAt.getTime() } : null;
    },
    async revoke(token: string) {
      const hashed = hashToken(token);
      if (persistent) await Sessions.deleteOne({ _id: hashed });
      else sessions.delete(hashed);
    },
  };
}
