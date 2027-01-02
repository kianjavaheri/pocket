import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { minifySync, transformWithOxc, type Plugin } from "vite";

/**
 * `import code from "x.ts?page"`: that file as text a page can run as it is, with what it exports in `const X` (for x.ts). So a
 * shared song's page works things out with the same code as the app. The file can't import anything itself.
 */
export const pageScript = (): Plugin => ({
	name: "page-script",
	enforce: "pre",
	async load(id) {
		if (!id.endsWith(".ts?page")) return null;
		const file = id.slice(0, -"?page".length);
		this.addWatchFile(file);
		const { code } = await transformWithOxc(readFileSync(file, "utf8"), file, { lang: "ts" });
		if (/^import /m.test(code)) throw new Error(`${file} imports something, so it can't go into a page`);
		const names = [...code.matchAll(/^export (?:async )?(?:const|function) (\w+)/gm)].map((m) => m[1]);
		const name = basename(file, ".ts").replace(/^./, (c) => c.toUpperCase());
		const all = `const ${name}=(()=>{${code.replace(/^export /gm, "")}\nreturn {${names.join(",")}}})();`;
		return `export default ${JSON.stringify(minifySync(file, all).code)}`;
	},
});
