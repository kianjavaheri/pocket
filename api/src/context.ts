import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

export type AppEnv = {
	Bindings: Env;
	Variables: { userId: string; sessionHash: string };
};

export const createRouter = () => new Hono<AppEnv>();

export function fail(status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503, error: string, message: string): never {
	throw new HTTPException(status, {
		res: Response.json({ error, message }, { status }),
	});
}

export const now = () => Date.now();
export const newId = () => crypto.randomUUID();

/** Public origin of this request, used to build absolute media/share URLs. */
export function originOf(req: Request): string {
	return new URL(req.url).origin;
}
