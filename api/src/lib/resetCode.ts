import { newId, now } from "../context.ts";
import { hmac } from "./crypto.ts";

const CODE_TTL = 15 * 60_000;
const MAX_ATTEMPTS = 5;
const HOUR = 3600_000;
const MAX_PER_HOUR = 3;
const MAX_PER_DAY = 5;

/**
 * Sending needs a domain set up in Cloudflare Email Sending, an `EMAIL` binding and an `EMAIL_FROM`
 * address in cloudflare.config.ts. Without them everything else works and this is simply off (README).
 */
type Mailer = { EMAIL?: SendEmail; EMAIL_FROM?: string };
export const canEmail = (env: Env): boolean => !!(env as Mailer).EMAIL && !!(env as Mailer).EMAIL_FROM;

/** What a code is for: a new password, or showing that an address is yours. */
export type CodeFor = "reset" | "confirm";
const hashOf = (env: Env, userId: string, code: string, kind: CodeFor) => hmac(env.MEDIA_SECRET, `${kind === "reset" ? "password-reset" : "confirm-email"}:${userId}:${code}`);

/** Eight digits, every value equally likely. */
function newCode(): string {
	const limit = Math.floor(2 ** 32 / 1e8) * 1e8;
	let n: number;
	do n = crypto.getRandomValues(new Uint32Array(1))[0]!;
	while (n >= limit);
	return String(n % 1e8).padStart(8, "0");
}

/** Emails a code if the address has an account and hasn't been sent too many. Says nothing either way. */
export async function sendCode(env: Env, email: string, kind: CodeFor): Promise<void> {
	const { EMAIL, EMAIL_FROM } = env as Mailer;
	if (!EMAIL || !EMAIL_FROM) return;
	const user = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
	if (!user) return;
	const t = now();
	const id = newId();
	const code = newCode();
	await env.DB.prepare("DELETE FROM password_resets WHERE created_at < ?").bind(t - 24 * HOUR).run();
	// Counted and added in one statement, so asking many times at once can't slip past the limit.
	const added = await env.DB.prepare(
		`INSERT INTO password_resets (id, user_id, code_hash, created_at, expires_at, kind)
		 SELECT ?1, ?2, ?3, ?4, ?5, ?7
		 WHERE (SELECT COUNT(*) FROM password_resets WHERE user_id = ?2 AND kind = ?7) < ${MAX_PER_DAY}
		   AND (SELECT COUNT(*) FROM password_resets WHERE user_id = ?2 AND kind = ?7 AND created_at > ?6) < ${MAX_PER_HOUR}`,
	)
		.bind(id, user.id, await hashOf(env, user.id, code, kind), t, t + CODE_TTL, t - HOUR, kind)
		.run();
	if (!added.meta.changes) return;
	const shown = `${code.slice(0, 4)} ${code.slice(4)}`;
	const reset = kind === "reset";
	const what = reset ? "choose a new password" : "confirm your email address";
	const why = reset ? "If you didn't ask for this, ignore this email. Your password stays the same." : "If you didn't make a Pocket account, ignore this email.";
	try {
		await EMAIL.send({
			to: email,
			from: { email: EMAIL_FROM, name: "Pocket" },
			subject: reset ? "Your Pocket password code" : "Confirm your email for Pocket",
			text: `Your code is ${shown}\n\nType it into Pocket to ${what}. It works for 15 minutes.\n\n${why}`,
			html: `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#111"><p>Type this code into Pocket to ${what}. It works for 15 minutes.</p><p style="font-size:30px;font-weight:600;letter-spacing:3px;margin:20px 0">${shown}</p><p style="color:#666">${why}</p></div>`,
		});
	} catch (e) {
		console.error(`${kind} email failed`, (e as Error).message);
		await env.DB.prepare("DELETE FROM password_resets WHERE id = ?").bind(id).run();
	}
}

/** Uses up the newest code sent to this user. True only once, and only for the right code. */
export async function spendCode(env: Env, userId: string, code: string, kind: CodeFor): Promise<boolean> {
	// The try is counted before the code is looked at, so parallel guesses each cost one.
	const row = await env.DB.prepare(
		`UPDATE password_resets SET attempts = attempts + 1
		 WHERE id = (SELECT id FROM password_resets WHERE user_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1)
		   AND used_at IS NULL AND expires_at > ? AND attempts < ${MAX_ATTEMPTS}
		 RETURNING id, code_hash`,
	)
		.bind(userId, kind, now())
		.first<{ id: string; code_hash: string }>();
	if (!row || row.code_hash !== (await hashOf(env, userId, code, kind))) return false;
	const spent = await env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now(), row.id).run();
	return spent.meta.changes === 1;
}
