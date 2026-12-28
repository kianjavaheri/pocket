import { renameProducer } from "../../../shared/types.ts";

/** Someone changed their name: the songs they produced say the new one, also those waiting in Recently deleted. */
export async function followName(DB: D1Database, userId: string, from: string, to: string): Promise<void> {
	const { results } = await DB.prepare("SELECT DISTINCT producer FROM tracks WHERE user_id = ? AND producer IS NOT NULL").bind(userId).all<{ producer: string }>();
	const stmts = [];
	for (const { producer } of results) {
		const next = renameProducer({ producer }, from, to);
		if (next && next !== producer) stmts.push(DB.prepare("UPDATE tracks SET producer = ? WHERE user_id = ? AND producer = ?").bind(next, userId, producer));
	}
	const alone = renameProducer({ producer: from }, from, to);
	if (alone) {
		stmts.push(
			DB.prepare(
				"UPDATE trash SET data = json_set(data, '$.tracks[0].producer', ?1) WHERE user_id = ?2 AND kind = 'track' AND lower(json_extract(data, '$.tracks[0].producer')) = lower(?3)",
			).bind(alone, userId, from),
		);
	}
	if (stmts.length) await DB.batch(stmts);
}
