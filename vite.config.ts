import { tmpdir } from "node:os";
import { join } from "node:path";
import workersLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

// Windows cannot open the local database when its path is very long, so a deeply
// nested copy of this project keeps its practice games in the temp folder instead.
const pathTooLong = process.platform === "win32" && import.meta.dirname.length > 100;

export default defineConfig({
	plugins: [
		cloudflare(pathTooLong ? { persistState: { path: join(tmpdir(), "dictionary-game") } } : {}),
	],
	fmt: { useTabs: true },
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: workersLint.ignorePatterns,
		options: { typeAware: true, typeCheck: true },
		rules: {
			// The screens use Preact, which takes plain HTML attributes such as class.
			"react/no-unknown-property": "off",
			"react/no-unescaped-entities": "off",
			"react/button-has-type": "off",
			"typescript/no-non-null-assertion": "off",
			"typescript/no-unsafe-type-assertion": "off",
			"quality/no-unsafe-dictionary-type": "off",
		},
		overrides: [
			{
				// `import * as entrypoint` lets defineConfig infer the Worker's types.
				// cf only reads the entrypoint's path and doesn't load the module.
				files: ["cloudflare.config.ts"],
				rules: { "import/no-namespace": "off" },
			},
			{
				// Workers Logs captures console output from the Worker.
				files: ["src/**"],
				rules: {
					"no-console": ["error", { allow: ["log", "warn", "error"] }],
				},
			},
		],
	},
});
