import type { Context } from "hono";
import { z } from "zod";
import { fail } from "../context.ts";

export async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
	let raw: unknown;
	try {
		raw = await c.req.json();
	} catch {
		fail(400, "invalid_json", "Request body must be JSON.");
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		fail(400, "invalid_request", issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request.");
	}
	return parsed.data;
}

export { z };
