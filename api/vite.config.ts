import { cpSync, existsSync, rmSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";
import { pageScript } from "./pageScript.ts";

// The landing page goes along with the web build. Copied here and not by the web build itself, because the
// Mac and Windows apps are made from that one, and they have no use for it.
const dist = new URL("../app/dist/", import.meta.url);
if (existsSync(dist)) {
	rmSync(new URL("landing", dist), { recursive: true, force: true });
	cpSync(new URL("../landing", import.meta.url), new URL("landing", dist), { recursive: true });
}

export default defineConfig({
	plugins: [pageScript(), cloudflare()],
	// The Expo web build (app/dist, from `npm run build:web` in app/) is served as static assets
	// by this same Worker, so the web app and API share an origin.
	publicDir: "../app/dist",
	fmt: { useTabs: true },
	lint: {
		options: { typeAware: true, typeCheck: true },
	},
});
