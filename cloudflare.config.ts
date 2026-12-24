import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "dictionary-game",
		compatibilityDate: "2026-12-17",
		entrypoint,
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*"],
		},
		observability: { enabled: true, logs: { enabled: true } },
		exports: {
			GameRoom: exports.durableObject({ storage: "sqlite" }),
			Family: exports.durableObject({ storage: "sqlite" }),
		},
		env: {
			// The one passcode the whole family shares. See .env.example.
			FAMILY_PASSCODE: bindings.secret(),
		},
	},
});
