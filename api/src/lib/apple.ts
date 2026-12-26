import { b64urlDecode } from "./crypto.ts";

// Verifies Sign in with Apple identity tokens (RS256 JWTs signed by Apple).

interface AppleJwk extends JsonWebKey {
	kid: string;
}

export interface AppleClaims {
	sub: string;
	email?: string;
	email_verified?: boolean | "true" | "false";
	aud: string;
	iss: string;
	exp: number;
	iat: number;
}

let jwksCache: { keys: AppleJwk[]; fetchedAt: number } | null = null;

async function appleKeys(force = false): Promise<AppleJwk[]> {
	if (!force && jwksCache && Date.now() - jwksCache.fetchedAt < 6 * 3600_000) return jwksCache.keys;
	const res = await fetch("https://appleid.apple.com/auth/keys");
	if (!res.ok) throw new Error(`Apple JWKS fetch failed: ${res.status}`);
	const { keys } = (await res.json()) as { keys: AppleJwk[] };
	jwksCache = { keys, fetchedAt: Date.now() };
	return keys;
}

const dec = new TextDecoder();

export async function verifyAppleToken(token: string, audiences: string[]): Promise<AppleClaims> {
	const parts = token.split(".");
	if (parts.length !== 3) throw new Error("Malformed token");
	const [h, p, s] = parts as [string, string, string];
	const header = JSON.parse(dec.decode(b64urlDecode(h))) as { kid?: string; alg?: string };
	if (header.alg !== "RS256" || !header.kid) throw new Error("Unsupported token");

	let jwk = (await appleKeys()).find((k) => k.kid === header.kid);
	if (!jwk) jwk = (await appleKeys(true)).find((k) => k.kid === header.kid);
	if (!jwk) throw new Error("Unknown signing key");

	const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
	const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
	if (!ok) throw new Error("Bad signature");

	const claims = JSON.parse(dec.decode(b64urlDecode(p))) as AppleClaims;
	if (claims.iss !== "https://appleid.apple.com") throw new Error("Bad issuer");
	if (!audiences.includes(claims.aud)) throw new Error("Bad audience");
	if (claims.exp * 1000 < Date.now()) throw new Error("Token expired");
	return claims;
}
