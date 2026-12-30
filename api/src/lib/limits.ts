import type { Context } from "hono";
import { type AppEnv, fail, now } from "../context.ts";
import { hmac } from "./crypto.ts";

const MIN = 60_000;
const GB = 1024 ** 3;

/** What an account can store. Until its address is confirmed it's little, so nobody can fill the bucket with made-up accounts. */
export const UNCONFIRMED_BYTES = 2 * GB;
export const CONFIRMED_BYTES = 50 * GB;

export const storageLimit = (u: { email_verified_at: number | null; storage_limit: number | null }): number | null =>
	u.storage_limit === -1 ? null : (u.storage_limit ?? (u.email_verified_at ? CONFIRMED_BYTES : UNCONFIRMED_BYTES));

export const LIMITS = {
	/** One address from one place. */
	login: { max: 10, ms: 15 * MIN },
	/** One place, whatever the address. */
	loginPlace: { max: 60, ms: 15 * MIN },
	/** One address from everywhere: high, or anyone could lock someone else out. */
	loginEmail: { max: 100, ms: 60 * MIN },
	signup: { max: 5, ms: 24 * 60 * MIN },
	signupAll: { max: 200, ms: 24 * 60 * MIN },
	code: { max: 20, ms: 15 * MIN },
	forgot: { max: 10, ms: 60 * MIN },
	/** Typing the current password while signed in. */
	password: { max: 10, ms: 15 * MIN },
} as const;
type Kind = keyof typeof LIMITS;

/** Where a request comes from. An IPv6 home has endless addresses, so those count per network. Null on a developer's machine. */
export function placeOf(c: Context<AppEnv>): string | null {
	const ip = c.req.header("cf-connecting-ip")?.trim();
	if (!ip || ip === "::1" || ip.startsWith("127.")) return null;
	if (!ip.includes(":") || ip.includes(".")) return ip;
	const [head = "", tail] = ip.toLowerCase().split("::");
	const start = head ? head.split(":") : [];
	const end = tail ? tail.split(":") : [];
	const all = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
	return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}

// Hashed: no list of addresses and who tried them.
const keyOf = async (env: Env, kind: Kind, who: string) => `${kind}:${await hmac(env.MEDIA_SECRET, `attempt:${kind}:${who}`)}`;

/** Counts a try, and refuses it when there were too many. Counted before anything is checked, so tries at once can't slip through. */
export async function countTry(c: Context<AppEnv>, kind: Kind, who: string | null): Promise<void> {
	if (who === null) return;
	const { max, ms } = LIMITS[kind];
	const t = now();
	const row = await c.env.DB.prepare(
		`INSERT INTO attempts (key, n, until) VALUES (?1, 1, ?2)
		 ON CONFLICT (key) DO UPDATE SET n = CASE WHEN until <= ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until <= ?3 THEN ?2 ELSE until END
		 RETURNING n, until`,
	)
		.bind(await keyOf(c.env, kind, who), t + ms, t)
		.first<{ n: number; until: number }>();
	if (row?.n === 1) c.executionCtx.waitUntil(c.env.DB.prepare("DELETE FROM attempts WHERE until <= ?").bind(t).run());
	if (!row || row.n <= max) return;
	const min = Math.max(1, Math.ceil((row.until - t) / MIN));
	fail(429, "slow_down", `Too many tries. Try again in ${min > 90 ? `${Math.ceil(min / 60)} hours` : min === 1 ? "a minute" : `${min} minutes`}.`);
}

/** It was right: takes that try back, so signing in often never counts against anyone. */
export async function forgetTry(c: Context<AppEnv>, tries: [Kind, string | null][], all: [Kind, string | null][] = []): Promise<void> {
	const { DB } = c.env;
	const some = async (list: typeof tries, sql: string) => Promise.all(list.filter(([, who]) => who !== null).map(async ([kind, who]) => DB.prepare(sql).bind(await keyOf(c.env, kind, who!))));
	const stmts = [...(await some(tries, "UPDATE attempts SET n = MAX(0, n - 1) WHERE key = ?")), ...(await some(all, "DELETE FROM attempts WHERE key = ?"))];
	if (stmts.length) await DB.batch(stmts);
}

/** Refuses an upload that would go over what this account can store. Recently deleted counts: its files are still there. */
export async function checkRoom(c: Context<AppEnv>, bytes: number): Promise<void> {
	const row = await c.env.DB.prepare(
		`SELECT email_verified_at, storage_limit,
		   (SELECT COALESCE(SUM(size_bytes), 0) FROM track_versions WHERE user_id = ?1) + (SELECT COALESCE(SUM(size_bytes), 0) FROM trash WHERE user_id = ?1)
		   + (SELECT COALESCE(SUM(size_bytes), 0) FROM project_files WHERE user_id = ?1) AS used
		 FROM users WHERE id = ?1`,
	)
		.bind(c.get("userId"))
		.first<{ email_verified_at: number | null; storage_limit: number | null; used: number }>();
	const limit = row && storageLimit(row);
	if (limit == null || row!.used + bytes <= limit) return;
	fail(403, "storage_full", `Your account is full (${Math.round(limit / GB)} GB). Delete songs you don't need, also from Recently deleted.`);
}
