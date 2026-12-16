import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflare()],
	// The Expo web build (app/dist, from `npm run build:web` in app/) is served as static assets
	// by this same Worker, so the web app and API share an origin.
	publicDir: "../app/dist",
	fmt: { useTabs: true },
	lint: {
		options: { typeAware: true, typeCheck: true },
	},
});
