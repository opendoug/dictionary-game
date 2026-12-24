import { env, exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";
import type { ArchivedGame, FoundEntry, GameRecord, Member } from "../src/archive.ts";
import type { View } from "../src/engine.ts";

const site = "https://example.com";
const call = (path: string, cookie = "", body?: unknown) =>
	exports.default.fetch(
		new Request(`${site}/api${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: { Cookie: cookie },
			body: body === undefined ? null : JSON.stringify(body),
		}),
	);

async function signIn() {
	const response = await call("/login", "", { passcode: env.FAMILY_PASSCODE });
	expect(response.status).toBe(200);
	return response.headers.get("Set-Cookie")!.split(";")[0];
}

async function addMember(cookie: string, name: string) {
	const response = await call("/members", cookie, { name });
	return response.json<Member>();
}

const connect = (code: string, player: string, cookie: string, origin = site) =>
	exports.default.fetch(
		new Request(`${site}/api/games/${code}/socket?player=${player}`, {
			headers: { Cookie: cookie, Upgrade: "websocket", Origin: origin },
		}),
	);

const entry = (id: string, authorId: string, text: string, kind: "real" | "fake") => ({
	id,
	authorId,
	text,
	kind,
	voters: [],
	funnyVoters: [],
	funniest: false,
});

it("keeps everyone without the passcode out", async () => {
	expect((await call("/members")).status).toBe(401);
	expect((await call("/archive")).status).toBe(401);
	expect((await call("/members", `dictionary=9999999999.${"0".repeat(64)}`)).status).toBe(401);
	expect((await call("/login", "", { passcode: "wrong" })).status).toBe(401);
	expect((await call("/members", await signIn())).status).toBe(200);
});

it("stops passcode guessing after ten tries", async () => {
	const family = exports.Family.getByName("lockout-test");
	for (let i = 0; i < 10; i++) {
		expect(await family.loginAllowed("1.2.3.4")).toBe(true);
		await family.loginFailed("1.2.3.4");
	}
	expect(await family.loginAllowed("1.2.3.4")).toBe(false);
	expect(await family.loginAllowed("5.6.7.8")).toBe(true);
});

it("connects players to a live game, and refuses other websites", async () => {
	const cookie = await signIn();
	const host = await addMember(cookie, "Hostess");
	const created = await call("/games", cookie, { playerId: host.id, laps: 2 });
	const { code } = await created.json<{ code: string }>();

	expect((await connect(code, host.id, cookie, "https://evil.example")).status).toBe(403);
	expect((await connect(code, "nobody", cookie)).status).toBe(400);

	const socket = (await connect(code, host.id, cookie)).webSocket!;
	const first = new Promise<string>((resolve) => {
		socket.addEventListener("message", (event) => resolve(String(event.data)));
	});
	socket.accept();
	const { view } = JSON.parse(await first) as { view: View };
	expect(view.phase).toBe("lobby");
	expect(view.laps).toBe(2);
	expect(view.players).toMatchObject([{ name: "Hostess", connected: true }]);
	socket.close();
});

it("archives, searches and stars definitions", async () => {
	const cookie = await signIn();
	const ann = await addMember(cookie, "Ann");
	expect((await addMember(cookie, "ann")).id).toBe(ann.id);
	const bob = await addMember(cookie, "Bob");
	const record: GameRecord = {
		id: "game-1",
		code: "TEST",
		startedAt: 1,
		finished: false,
		players: [
			{ ...ann, score: 0 },
			{ ...bob, score: 0 },
		],
		rounds: [
			{
				id: "r1",
				n: 1,
				word: "petrichor",
				pickerId: ann.id,
				points: [],
				entries: [
					entry("e2", bob.id, "100% wool.", "fake"),
					entry("e1", ann.id, "Smell of rain.", "real"),
				],
			},
		],
	};
	const family = exports.Family.getByName("family");
	await family.saveGame(record);
	expect((await call("/stars", cookie, { entryId: "e2", playerId: ann.id, on: true })).status).toBe(
		200,
	);
	await family.saveGame({ ...record, finished: true }); // saving again must keep the star

	const search = async (query: string) => {
		const response = await call(`/archive/search?${query}`, cookie);
		return response.json<Array<FoundEntry>>();
	};
	expect(await search("q=100%25")).toMatchObject([{ id: "e2", author: "Bob", stars: 1 }]);
	expect(await search("q=50%25")).toEqual([]);
	expect(await search(`player=${ann.id}`)).toEqual([]);
	expect(await (await call("/archive/hall", cookie)).json()).toHaveLength(1);
	const game = await (await call("/archive/games/game-1", cookie)).json<ArchivedGame>();
	expect(game.finished).toBe(true);
	expect(game.stars).toEqual({ e2: [ann.id] });
});
