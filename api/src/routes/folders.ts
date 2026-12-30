import type { FolderMap, FolderRoot } from "../../../shared/types.ts";
import { createRouter, fail, now } from "../context.ts";
import { body, z } from "../lib/validate.ts";

/** The export folders of each computer, to look through on other devices. */
export const folders = createRouter();

/** D1 holds 2 MB per value. */
const MAX_DATA = 1_800_000;

folders.get("/", async (c) => {
	const { results } = await c.env.DB.prepare("SELECT device_id, device_name, data, updated_at FROM folder_maps WHERE user_id = ? ORDER BY updated_at DESC")
		.bind(c.get("userId"))
		.all<{ device_id: string; device_name: string; data: string; updated_at: number }>();
	return c.json(results.map((r): FolderMap => ({ deviceId: r.device_id, deviceName: r.device_name, roots: JSON.parse(r.data) as FolderRoot[], updatedAt: r.updated_at })));
});

folders.put("/", async (c) => {
	const input = await body(
		c,
		z.object({
			deviceId: z.string().min(1).max(60),
			deviceName: z.string().trim().min(1).max(60),
			roots: z.array(z.object({ name: z.string().max(255), songs: z.array(z.tuple([z.string().max(2000), z.string().max(80)])).max(20_000) })).max(50),
		}),
	);
	const { DB } = c.env;
	if (!input.roots.length) {
		await DB.prepare("DELETE FROM folder_maps WHERE user_id = ? AND device_id = ?").bind(c.get("userId"), input.deviceId).run();
		return c.body(null, 204);
	}
	const data = JSON.stringify(input.roots);
	if (new TextEncoder().encode(data).length > MAX_DATA) fail(413, "too_large", "These folders have too many files to show on other devices.");
	await DB.batch([
		DB.prepare(
			`INSERT INTO folder_maps (user_id, device_id, device_name, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
			 ON CONFLICT (user_id, device_id) DO UPDATE SET device_name = ?3, data = ?4, updated_at = ?5`,
		).bind(c.get("userId"), input.deviceId, input.deviceName, data, now()),
		// Someone with more computers than this has old ones among them.
		DB.prepare("DELETE FROM folder_maps WHERE user_id = ?1 AND device_id NOT IN (SELECT device_id FROM folder_maps WHERE user_id = ?1 ORDER BY updated_at DESC LIMIT 10)").bind(c.get("userId")),
	]);
	return c.body(null, 204);
});
