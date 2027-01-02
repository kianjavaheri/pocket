import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";
import { pageScript } from "./pageScript.ts";

export default defineConfig({
	plugins: [pageScript(), cloudflareTest({ config: true })],
});
