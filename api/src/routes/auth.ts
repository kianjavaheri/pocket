import type { MiddlewareHandler } from "hono";
import type { AuthResponse, User } from "../../../shared/types.ts";
import { type AppEnv, createRouter, fail, newId, now } from "../context.ts";
import { verifyAppleToken } from "../lib/apple.ts";
import { hashPassword, randomToken, sha256, verifyPassword } from "../lib/crypto.ts";
import { followName } from "../lib/producers.ts";
import { canEmail, sendResetCode, spendResetCode } from "../lib/resetCode.ts";
import { body, z } from "../lib/validate.ts";

const SESSION_TTL = 180 * 24 * 3600_000; // 180 days, sliding
const TOUCH_INTERVAL = 24 * 3600_000;

interface UserRow {
	id: string;
	email: string | null;
	password_hash: string | null;
	apple_sub: string | null;
	display_name: string;
	created_at: number;
}

export const toUser = (u: UserRow): User => ({
	id: u.id,
	email: u.email,
	displayName: u.display_name,
	hasApple: !!u.apple_sub,
	hasPassword: !!u.password_hash,
	createdAt: u.created_at,
});

async function createSession(env: Env, user: UserRow, deviceName: string): Promise<AuthResponse> {
	const token = randomToken();
	const t = now();
	await env.DB.prepare(
		"INSERT INTO sessions (token_hash, user_id, device_name, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
	)
		.bind(await sha256(token), user.id, deviceName.slice(0, 80), t, t, t + SESSION_TTL)
		.run();
	return { token, user: toUser(user) };
}

/** Bearer-token auth for all /api routes except auth + public endpoints. */
/** User id for a valid, unexpired session token (or null). */
export async function userForToken(env: Env, token: string): Promise<string | null> {
	if (!token) return null;
	const session = await env.DB.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?")
		.bind(await sha256(token))
		.first<{ user_id: string; expires_at: number }>();
	return session && session.expires_at >= now() ? session.user_id : null;
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
	const header = c.req.header("authorization") ?? "";
	const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
	if (!token) fail(401, "unauthorized", "Sign in required.");
	const hash = await sha256(token);
	const session = await c.env.DB.prepare("SELECT user_id, last_used_at, expires_at FROM sessions WHERE token_hash = ?")
		.bind(hash)
		.first<{ user_id: string; last_used_at: number; expires_at: number }>();
	if (!session || session.expires_at < now()) fail(401, "unauthorized", "Session expired. Sign in again.");
	if (now() - session.last_used_at > TOUCH_INTERVAL) {
		c.executionCtx.waitUntil(
			c.env.DB.prepare("UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE token_hash = ?")
				.bind(now(), now() + SESSION_TTL, hash)
				.run(),
		);
	}
	c.set("userId", session.user_id);
	c.set("sessionHash", hash);
	await next();
};

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8, "Password must be at least 8 characters.").max(200);
const device = z.string().max(80).optional().default("");

const audiencesOf = (env: Env) => env.APPLE_AUDIENCES.split(",").map((s) => s.trim()).filter(Boolean);

export const auth = createRouter();

auth.post("/signup", async (c) => {
	const input = await body(c, z.object({ email, password, displayName: z.string().trim().max(60).optional(), deviceName: device }));
	const exists = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(input.email).first();
	if (exists) fail(409, "email_taken", "An account with this email already exists.");
	const user: UserRow = {
		id: newId(),
		email: input.email,
		password_hash: await hashPassword(input.password),
		apple_sub: null,
		display_name: input.displayName || input.email.split("@")[0]!,
		created_at: now(),
	};
	await c.env.DB.prepare("INSERT INTO users (id, email, password_hash, display_name, created_at) VALUES (?, ?, ?, ?, ?)")
		.bind(user.id, user.email, user.password_hash, user.display_name, user.created_at)
		.run();
	return c.json(await createSession(c.env, user, input.deviceName), 201);
});

auth.post("/login", async (c) => {
	const input = await body(c, z.object({ email, password: z.string().max(200), deviceName: device }));
	const user = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(input.email).first<UserRow>();
	// Always run a hash so response timing doesn't reveal whether the email exists.
	const ok = user?.password_hash
		? await verifyPassword(input.password, user.password_hash)
		: (await hashPassword(input.password), false);
	if (!user || !ok) fail(401, "invalid_credentials", "Email or password is incorrect.");
	return c.json(await createSession(c.env, user, input.deviceName));
});

auth.post("/apple", async (c) => {
	const input = await body(
		c,
		z.object({ identityToken: z.string().min(20), displayName: z.string().trim().max(60).optional(), deviceName: device }),
	);
	let claims;
	try {
		claims = await verifyAppleToken(input.identityToken, audiencesOf(c.env));
	} catch (e) {
		fail(401, "invalid_apple_token", `Apple sign-in failed: ${(e as Error).message}`);
	}
	const { DB } = c.env;
	let user = await DB.prepare("SELECT * FROM users WHERE apple_sub = ?").bind(claims.sub).first<UserRow>();
	const appleEmail = claims.email?.toLowerCase() ?? null;
	const verified = claims.email_verified === true || claims.email_verified === "true";

	if (!user && appleEmail && verified) {
		// Link to an existing email account — Apple has verified ownership of the address.
		user = await DB.prepare("SELECT * FROM users WHERE email = ?").bind(appleEmail).first<UserRow>();
		if (user) {
			await DB.prepare("UPDATE users SET apple_sub = ? WHERE id = ?").bind(claims.sub, user.id).run();
			user.apple_sub = claims.sub;
		}
	}
	if (!user) {
		user = {
			id: newId(),
			email: appleEmail,
			password_hash: null,
			apple_sub: claims.sub,
			display_name: input.displayName || appleEmail?.split("@")[0] || "Producer",
			created_at: now(),
		};
		await DB.prepare("INSERT INTO users (id, email, apple_sub, display_name, created_at) VALUES (?, ?, ?, ?, ?)")
			.bind(user.id, user.email, user.apple_sub, user.display_name, user.created_at)
			.run();
	}
	return c.json(await createSession(c.env, user, input.deviceName));
});

/** Emails a code for a new password. The answer never says whether the address has an account. */
auth.post("/forgot", async (c) => {
	const input = await body(c, z.object({ email }));
	if (!canEmail(c.env))
		fail(503, "email_off", "Pocket can't send emails yet. If your account uses Apple, open Pocket on your iPhone, continue with Apple, then choose Password in Profile.");
	c.executionCtx.waitUntil(sendResetCode(c.env, input.email));
	return c.json({ ok: true });
});

auth.post("/reset", async (c) => {
	const input = await body(c, z.object({ email, code: z.string().max(40), password, deviceName: device }));
	const code = input.code.replace(/\D/g, "");
	const user = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(input.email).first<UserRow>();
	if (!user || !(await spendResetCode(c.env, user.id, code)))
		fail(400, "bad_code", "That code is wrong or has expired. Check it, or send a new one.");
	const hash = await hashPassword(input.password);
	// Whoever was signed in with the old password is out.
	await c.env.DB.batch([
		c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, user.id),
		c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
	]);
	return c.json(await createSession(c.env, { ...user, password_hash: hash }, input.deviceName));
});

/** Authenticated account routes, mounted under /api/me. */
export const me = createRouter();

me.get("/", async (c) => {
	const user = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(c.get("userId")).first<UserRow>();
	if (!user) fail(404, "not_found", "Account not found.");
	return c.json(toUser(user));
});

me.patch("/", async (c) => {
	const input = await body(c, z.object({ displayName: z.string().trim().min(1).max(60) }));
	const { DB } = c.env;
	const user = await DB.prepare("SELECT * FROM users WHERE id = ?").bind(c.get("userId")).first<UserRow>();
	if (!user) fail(404, "not_found", "Account not found.");
	// Songs first: if this stops halfway, saving the name again finishes it.
	if (user.display_name !== input.displayName) await followName(DB, user.id, user.display_name, input.displayName);
	await DB.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(input.displayName, user.id).run();
	return c.json(toUser({ ...user, display_name: input.displayName }));
});

const APPLE_FRESH = 10 * 60_000;

/**
 * Sets a new password. Being signed in isn't enough: it takes the current password, or signing in with
 * Apple again just now (accounts made with Apple have no password, and it's the way back in after
 * forgetting one). Refusals are 403, because the apps sign out on a 401.
 */
me.post("/password", async (c) => {
	const input = await body(
		c,
		z.object({ currentPassword: z.string().max(200).optional(), identityToken: z.string().min(20).max(5000).optional(), password }),
	);
	const user = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(c.get("userId")).first<UserRow>();
	if (!user) fail(404, "not_found", "Account not found.");
	if (!user.email) fail(409, "no_email", "This account has no email address, so a password couldn't sign in to it.");
	if (input.identityToken) {
		const claims = await verifyAppleToken(input.identityToken, audiencesOf(c.env)).catch(() => null);
		if (!claims) fail(403, "invalid_apple_token", "Apple couldn't confirm it's you. Try again.");
		if (!user.apple_sub || claims.sub !== user.apple_sub) fail(403, "wrong_apple_id", "That Apple ID belongs to a different account.");
		if (!(claims.iat * 1000 > now() - APPLE_FRESH)) fail(403, "stale_apple_token", "Confirm with Apple again.");
	} else if (!user.password_hash) {
		fail(403, "needs_apple", "This account has no password yet. Set one in Pocket on your iPhone, where Apple can confirm it's you.");
	} else if (!input.currentPassword || !(await verifyPassword(input.currentPassword, user.password_hash))) {
		fail(403, "wrong_password", "Your current password is incorrect.");
	}
	const hash = await hashPassword(input.password);
	await c.env.DB.batch([
		c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, user.id),
		c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").bind(user.id, c.get("sessionHash")),
		// A code still sitting in an inbox shouldn't outlive the password it was for.
		c.env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now(), user.id),
	]);
	return c.json(toUser({ ...user, password_hash: hash }));
});

me.post("/logout", async (c) => {
	await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(c.get("sessionHash")).run();
	return c.body(null, 204);
});
