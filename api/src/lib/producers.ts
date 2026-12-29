import { renameProducer } from "../../../shared/types.ts";

/** Someone changed their name: the songs they produced or are heard on say the new one, also those waiting in Recently deleted. */
export async function followName(DB: D1Database, userId: string, from: string, to: string): Promise<void> {
	const stmts = [];
	const alone = renameProducer({ producer: from }, from, to);
	for (const part of ["producer", "vocalist"] as const) {
		const { results } = await DB.prepare(`SELECT DISTINCT ${part} AS names FROM tracks WHERE user_id = ? AND ${part} IS NOT NULL`).bind(userId).all<{ names: string }>();
		for (const { names } of results) {
			const next = renameProducer({ producer: names }, from, to);
			if (next && next !== names) stmts.push(DB.prepare(`UPDATE tracks SET ${part} = ? WHERE user_id = ? AND ${part} = ?`).bind(next, userId, names));
		}
		if (alone) {
			stmts.push(
				DB.prepare(
					`UPDATE trash SET data = json_set(data, '$.tracks[0].${part}', ?1) WHERE user_id = ?2 AND kind = 'track' AND lower(json_extract(data, '$.tracks[0].${part}')) = lower(?3)`,
				).bind(alone, userId, from),
			);
		}
	}
	if (stmts.length) await DB.batch(stmts);
}
