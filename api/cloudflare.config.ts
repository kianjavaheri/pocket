import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "pocket",
		compatibilityDate: "2026-12-08",
		entrypoint,
		observability: { enabled: true },
		exports: {
			default: exports.worker(),
			// Per-user WebSocket hub that tells open clients to resync (src/live.ts).
			LiveHub: exports.durableObject({ storage: "sqlite" }),
		},
		// Web app (Expo SPA) as static assets; API, media and share pages always hit the Worker, and so do
		// "/" (the landing page, or the app for who's signed in) and the landing page's videos (src/landing.ts).
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/", "/api/*", "/s/*", "/landing/media/*"],
		},
		env: {
			ASSETS: bindings.assets(),
			DB: bindings.d1({ id: "71fe079c-8020-4bf8-b58d-569288f3c0f5", name: "pocket-db" }),
			BUCKET: bindings.r2({ name: "pocket-audio" }),
			// HMAC key for signed, expiring media URLs (audio streams, covers, share links).
			MEDIA_SECRET: bindings.secret(),
			// Comma-separated Sign in with Apple audiences: iOS bundle ID (+ web Services ID later).
			APPLE_AUDIENCES: bindings.text("com.kianjavaheri.pocket"),
		},
	},
});
