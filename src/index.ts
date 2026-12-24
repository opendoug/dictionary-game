import { env, exports } from "cloudflare:workers";
import { hasSession, passcodeMatches, sessionCookie } from "./auth.ts";
import { MAX_LAPS } from "./engine.ts";

export { Family } from "./family.ts";
export { GameRoom } from "./room.ts";

// No vowels, so codes can't spell anything; no look-alike letters either.
const CODE_LETTERS = "BCDFGHJKMNPQRSTVWXZ";

const fail = (status: number, error: string) => Response.json({ error }, { status });

function newCode() {
	const bytes = crypto.getRandomValues(new Uint8Array(4));
	return [...bytes].map((b) => CODE_LETTERS[b % CODE_LETTERS.length]).join("");
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
	const body: unknown = await request.json().catch(() => null);
	return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

async function api(request: Request, url: URL): Promise<Response> {
	const path = url.pathname.slice("/api".length);
	const route = `${request.method} ${path}`;
	const family = exports.Family.getByName("family");

	if (route === "POST /login") {
		const ip = request.headers.get("CF-Connecting-IP") ?? "local";
		if (!(await family.loginAllowed(ip))) {
			return fail(429, "Too many tries. Wait 15 minutes and try again.");
		}
		const { passcode } = await readBody(request);
		if (!(await passcodeMatches(text(passcode), env.FAMILY_PASSCODE))) {
			await family.loginFailed(ip);
			return fail(401, "That's not the family passcode.");
		}
		const cookie = await sessionCookie(env.FAMILY_PASSCODE, url.protocol === "https:");
		return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie } });
	}

	if (!(await hasSession(request, env.FAMILY_PASSCODE))) {
		return fail(401, "Enter the family passcode first.");
	}

	if (route === "GET /members") {
		return Response.json(await family.members());
	}

	if (route === "POST /members") {
		const name = text((await readBody(request)).name).replaceAll(/\s+/g, " ");
		if (!name || name.length > 24) {
			return fail(400, "Use a name of 1 to 24 characters.");
		}
		return Response.json(await family.addMember(name));
	}

	if (route === "POST /games") {
		const body = await readBody(request);
		const host = await family.member(text(body.playerId));
		if (!host) {
			return fail(400, "Choose who you are first.");
		}
		const laps = Number(body.laps);
		if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) {
			return fail(400, "Choose how many turns each.");
		}
		for (let attempt = 0; attempt < 10; attempt++) {
			const code = newCode();
			if (await exports.GameRoom.getByName(code).create(code, laps, host)) {
				return Response.json({ code });
			}
		}
		return fail(503, "Couldn't find a free game code. Try again.");
	}

	const socket = /^GET \/games\/([A-Z]{4})\/socket$/.exec(route);
	if (socket) {
		if (request.headers.get("Upgrade") !== "websocket") {
			return fail(426, "Expected a live connection.");
		}
		if (request.headers.get("Origin") !== url.origin) {
			return fail(403, "Wrong site.");
		}
		const player = await family.member(url.searchParams.get("player") ?? "");
		if (!player) {
			return fail(400, "Choose who you are first.");
		}
		const headers = new Headers(request.headers);
		headers.set("X-Player-Id", player.id);
		headers.set("X-Player-Name", encodeURIComponent(player.name));
		return exports.GameRoom.getByName(socket[1]).fetch(new Request(request.url, { headers }));
	}

	if (route === "GET /archive") {
		return Response.json(await family.games());
	}
	if (route === "GET /archive/hall") {
		return Response.json(await family.hallOfFame());
	}
	if (route === "GET /archive/search") {
		return Response.json(
			await family.search(
				text(url.searchParams.get("q")).slice(0, 100),
				url.searchParams.get("player") ?? "",
			),
		);
	}

	const archived = /^GET \/archive\/games\/([\w-]+)$/.exec(route);
	if (archived) {
		const game = await family.game(archived[1]);
		return game ? Response.json(game) : fail(404, "That game isn't in the archive.");
	}

	if (route === "POST /stars") {
		const body = await readBody(request);
		const saved = await family.setStar(text(body.entryId), text(body.playerId), body.on === true);
		return saved ? Response.json({ ok: true }) : fail(404, "Couldn't star that one.");
	}

	return fail(404, "Not found.");
}

export default {
	async fetch(request): Promise<Response> {
		const url = new URL(request.url);
		if (!url.pathname.startsWith("/api/")) {
			return new Response("Not found", { status: 404 });
		}
		try {
			return await api(request, url);
		} catch (error) {
			console.error({ message: "Request failed", path: url.pathname, error: String(error) });
			return fail(500, "Something went wrong. Try again.");
		}
	},
} satisfies ExportedHandler<Env>;
