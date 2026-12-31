import type { Context } from "hono";
import { type AppEnv, fail, now } from "../context.ts";
import { hmac } from "./crypto.ts";

const MIN = 60_000;
const GB = 1024 ** 3;

/** What an account can store. For one account it can be something else: `users.storage_limit`, in bytes (-1: no limit). */
export const STORAGE_BYTES = GB;

export const storageLimit = (u: { storage_limit: number | null }): number | null => (u.storage_limit === -1 ? null : (u.storage_limit ?? STORAGE_BYTES));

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

/** The storage throws unfinished uploads away after this long. */
const UPLOAD_LIFE = 7 * 24 * 60 * MIN;
/**
 * Bytes of the account `?1` in the database, uploads on their way too (since `?2`). Recently deleted counts: its files are
 * still there. Only covers aren't in it (coverBytes).
 */
const USED = `((SELECT COALESCE(SUM(size_bytes), 0) FROM track_versions WHERE user_id = ?1 AND (status = 'ready' OR started_at > ?2))
	+ (SELECT COALESCE(SUM(size_bytes), 0) FROM trash WHERE user_id = ?1) + (SELECT COALESCE(SUM(size_bytes), 0) FROM project_files WHERE user_id = ?1))`;

async function coverBytes(env: Env, userId: string): Promise<number> {
	let sum = 0;
	let cursor: string | undefined;
	do {
		const page = await env.BUCKET.list({ prefix: `u/${userId}/c/`, cursor });
		for (const o of page.objects) sum += o.size;
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return sum;
}

/** What an account has stored, to the byte, and what it can. */
export async function storageOf(env: Env, userId: string): Promise<{ used: number; covers: number; limit: number | null }> {
	const [row, covers] = await Promise.all([
		env.DB.prepare(`SELECT storage_limit, ${USED} AS used FROM users WHERE id = ?1`).bind(userId, now() - UPLOAD_LIFE).first<{ storage_limit: number | null; used: number }>(),
		coverBytes(env, userId),
	]);
	return { used: (row?.used ?? 0) + covers, covers, limit: row ? storageLimit(row) : STORAGE_BYTES };
}

const size = (bytes: number) => (bytes >= GB ? `${Math.round((bytes / GB) * 10) / 10} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);

const tooFull = (bytes: number, used: number, limit: number): never => {
	const left = limit - used;
	const why = left < 1024 ** 2 ? `Your cloud storage is full (${size(limit)}).` : `Not enough room: this is ${size(bytes)}, and ${size(left)} of your ${size(limit)} is left.`;
	return fail(403, "storage_full", `${why} Delete songs you don't need, also from Recently deleted.`);
};

/** Refuses what would go over what this account can store. `instead`: bytes that go away for it. */
export async function checkRoom(c: Context<AppEnv>, bytes: number, instead = 0): Promise<{ statement: (insert: string, ...values: unknown[]) => Promise<void> }> {
	const userId = c.get("userId");
	const { used, covers, limit } = await storageOf(c.env, userId);
	if (limit !== null && used + bytes - instead > limit) tooFull(bytes, used, limit);
	return {
		/**
		 * Runs "INSERT INTO table (…)" with one row, `user_id` first, only if there's still room at that very moment: many
		 * uploads that start at once would all see the same empty space.
		 */
		async statement(insert, ...values) {
			const done = await c.env.DB.prepare(`${insert} SELECT ?1, ${values.map((_, i) => `?${i + 5}`).join(", ")} WHERE ?3 IS NULL OR ${USED} + ?4 <= ?3`)
				.bind(userId, now() - UPLOAD_LIFE, limit === null ? null : limit - covers, bytes, ...values)
				.run();
			if (!done.meta.changes) tooFull(bytes, limit!, limit!);
		},
	};
}
