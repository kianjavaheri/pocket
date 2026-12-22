import { createRouter, fail, originOf } from "../context.ts";
import { loadTracks } from "../lib/library.ts";
import { listTrash, purge, restore } from "../lib/trash.ts";
import { refreshStatus } from "./tracks.ts";

/** Recently deleted songs and versions. */
export const trash = createRouter();

trash.get("/", async (c) => {
	await purge(c.env, c.get("userId"), "expired");
	return c.json(await listTrash({ env: c.env, origin: originOf(c.req.raw) }, c.get("userId")));
});

/** Answers with the song that's back (or whose version is). */
trash.post("/:id/restore", async (c) => {
	const userId = c.get("userId");
	const songId = await restore(c.env.DB, userId, c.req.param("id"));
	if (!songId) fail(404, "not_found", "That isn't in Recently deleted any more.");
	await refreshStatus(c.env.DB, songId, false);
	const [track] = await loadTracks({ env: c.env, origin: originOf(c.req.raw) }, userId, songId);
	if (!track) fail(404, "not_found", "Track not found.");
	return c.json(track);
});

trash.delete("/", async (c) => {
	await purge(c.env, c.get("userId"), "all");
	return c.body(null, 204);
});

trash.delete("/:id", async (c) => {
	await purge(c.env, c.get("userId"), { id: c.req.param("id") });
	return c.body(null, 204);
});
