import type { VersionRow } from "./library.ts";

/** Every file an account has is under this. */
const folderOf = (userId: string) => `u/${userId}/`;

async function eraseFiles(bucket: R2Bucket, userId: string): Promise<void> {
	for (;;) {
		const page = await bucket.list({ prefix: folderOf(userId), limit: 1000 });
		if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
		if (!page.truncated) return;
	}
}

/** Files first: if this stops halfway the account is still there, and deleting it again finishes the job. */
export async function eraseAccount(env: Env, userId: string): Promise<void> {
	if (!userId) throw new Error("no account");
	const { results } = await env.DB.prepare(
		`SELECT r2_key, r2_upload_id FROM track_versions WHERE user_id = ?1 AND status = 'uploading' AND r2_upload_id IS NOT NULL
		 UNION ALL SELECT r2_key, r2_upload_id FROM project_files WHERE user_id = ?1 AND r2_upload_id IS NOT NULL`,
	)
		.bind(userId)
		.all<Pick<VersionRow, "r2_key" | "r2_upload_id">>();
	for (const v of results) await env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id!).abort().catch(() => {});
	await eraseFiles(env.BUCKET, userId);
	// Everything else goes along with it (ON DELETE CASCADE).
	await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
	// Something uploaded while this ran.
	await eraseFiles(env.BUCKET, userId);
}
