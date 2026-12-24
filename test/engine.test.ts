import { describe, expect, it } from "vite-plus/test";
import { act, createGame, GameError, join, scores, tidy, viewFor } from "../src/engine.ts";
import type { Action, Game } from "../src/engine.ts";

const everyone = new Set(["a", "b", "c", "d"]);
const ctx = { connected: everyone, random: () => 0.999 }; // 0.999 keeps shuffles in order
const run = (g: Game, ...steps: Array<[string, Action]>) =>
	steps.reduce((game, [who, action]) => act(game, who, action, ctx), g);

function lobby(laps = 1) {
	const g = createGame({ code: "TEST", laps, host: { id: "a", name: "Ann" }, now: 0 });
	join(g, { id: "b", name: "Bob" });
	join(g, { id: "c", name: "Cat" });
	join(g, { id: "d", name: "Dee" });
	return g;
}
const no: Action = { type: "answerPoll", knows: false };
const def = (text: string): Action => ({ type: "submitDefinition", text });

const writing = (laps = 1) =>
	run(
		lobby(laps),
		["a", { type: "start" }],
		["a", { type: "submitWord", word: "petrichor" }],
		["b", no],
		["c", no],
		["d", no],
	);
const reviewing = (laps = 1) =>
	run(
		writing(laps),
		["a", def("the smell of rain on dry ground")],
		["b", def("a wet dog.")],
		["c", def("scent of earth after rain")],
		["d", def("a small Roman coin")],
	);
const idOf = (g: Game, author: string) => g.round!.entries.find((e) => e.authorId === author)!.id;

function voting(g: Game, matches: Array<string> = []) {
	g = act(g, "a", { type: "confirmMatches", entryIds: matches }, ctx);
	while (g.phase === "read") {
		g = act(g, "a", { type: "readNext", from: g.round!.readCount }, ctx);
	}
	return g;
}
function revealAll(g: Game) {
	while (g.phase === "reveal") {
		g = act(g, "a", { type: "revealNext", from: g.round!.revealCount }, ctx);
	}
	return g;
}

const toFunniest = () => revealAll(act(voting(reviewing()), "a", { type: "closeVoting" }, ctx));

describe("rounds", () => {
	it("needs three players", () => {
		const g = createGame({ code: "T", laps: 1, host: { id: "a", name: "A" }, now: 0 });
		join(g, { id: "b", name: "B" });
		expect(() => act(g, "a", { type: "start" }, ctx)).toThrow(GameError);
	});

	it("sends the picker back for another word if anyone knows it", () => {
		const g = run(
			lobby(),
			["a", { type: "start" }],
			["a", { type: "submitWord", word: "cat" }],
			["b", { type: "answerPoll", knows: true }],
			["c", no],
		);
		expect(g.phase).toBe("poll");
		const after = act(g, "d", no, ctx);
		expect(after.phase).toBe("pick");
		expect(after.round!.rejected).toEqual(["cat"]);
		expect(() => act(after, "a", { type: "submitWord", word: "Cat" }, ctx)).toThrow();
	});

	it("scores guesses, fooled voters and funniest, and nothing for the picker", () => {
		let g = voting(reviewing());
		g = run(
			g,
			["b", { type: "vote", entryId: idOf(g, "a") }],
			["c", { type: "vote", entryId: idOf(g, "b") }],
			["d", { type: "vote", entryId: idOf(g, "b") }],
		);
		expect(g.phase).toBe("reveal");
		expect(g.round!.revealOrder.at(-1)).toBe(idOf(g, "a"));
		expect(g.round!.revealOrder.at(-2)).toBe(idOf(g, "b"));
		g = revealAll(g);
		expect(g.phase).toBe("funniest");
		g = run(
			g,
			["a", { type: "voteFunniest", entryId: idOf(g, "d") }],
			["b", { type: "voteFunniest", entryId: idOf(g, "d") }],
			["c", { type: "voteFunniest", entryId: null }],
			["d", { type: "voteFunniest", entryId: idOf(g, "c") }],
		);
		expect(g.phase).toBe("between");
		expect(scores(g)).toEqual({ b: 3, d: 1 });
	});

	it("gives every tied funniest entry a point, and none when nobody laughs", () => {
		let g = toFunniest();
		g = run(
			g,
			["a", { type: "voteFunniest", entryId: idOf(g, "b") }],
			["b", { type: "voteFunniest", entryId: idOf(g, "c") }],
			["a", { type: "closeVoting" }],
		);
		expect(scores(g)).toEqual({ b: 1, c: 1 });
		const none: Action = { type: "voteFunniest", entryId: null };
		const quiet = run(toFunniest(), ["a", none], ["b", none], ["c", none], ["d", none]);
		expect(quiet.phase).toBe("between");
		expect(scores(quiet)).toEqual({});
	});

	it("pulls a matching fake from the ballot, scores it and sits its author out", () => {
		const r = reviewing();
		let g = voting(r, [idOf(r, "c")]);
		expect(g.round!.ballot).not.toContain(idOf(g, "c"));
		expect(g.round!.ballot).toHaveLength(3);
		expect(() => act(g, "c", { type: "vote", entryId: idOf(g, "a") }, ctx)).toThrow();
		expect(viewFor(g, "c", everyone).round!.iMatched).toBe(true);
		g = run(
			g,
			["b", { type: "vote", entryId: idOf(g, "d") }],
			["d", { type: "vote", entryId: idOf(g, "a") }],
		);
		expect(g.phase).toBe("reveal");
		g = act(revealAll(g), "a", { type: "closeVoting" }, ctx);
		expect(scores(g)).toEqual({ c: 1, d: 2 });
	});

	it("skips the vote when every fake was correct", () => {
		const r = reviewing();
		let g = act(
			r,
			"a",
			{ type: "confirmMatches", entryIds: ["b", "c", "d"].map((p) => idOf(r, p)) },
			ctx,
		);
		expect(g.phase).toBe("reveal");
		g = revealAll(g);
		expect(g.phase).toBe("between");
		expect(scores(g)).toEqual({ b: 1, c: 1, d: 1 });
	});

	it("allows voting for your own as a bluff, which never scores", () => {
		let g = voting(reviewing());
		expect(() => act(g, "a", { type: "vote", entryId: idOf(g, "b") }, ctx)).toThrow();
		g = run(
			g,
			["b", { type: "vote", entryId: idOf(g, "b") }],
			["c", { type: "vote", entryId: idOf(g, "b") }],
			["d", { type: "vote", entryId: idOf(g, "d") }],
		);
		g = act(revealAll(g), "a", { type: "closeVoting" }, ctx);
		expect(scores(g)).toEqual({ b: 1 });
	});

	it("counts a vote for yourself as funniest", () => {
		let g = revealAll(act(voting(reviewing()), "a", { type: "closeVoting" }, ctx));
		g = run(
			g,
			["b", { type: "voteFunniest", entryId: idOf(g, "b") }],
			["a", { type: "closeVoting" }],
		);
		expect(scores(g)).toEqual({ b: 1 });
	});

	it("ignores a double tap", () => {
		const g = act(reviewing(), "a", { type: "confirmMatches", entryIds: [] }, ctx);
		const next = act(g, "a", { type: "readNext", from: 1 }, ctx);
		expect(() => act(next, "a", { type: "readNext", from: 1 }, ctx)).toThrow();
	});

	it("gives everyone the same number of turns, then ends", () => {
		let g = run(lobby(2), ["a", { type: "start" }]);
		const pickers: Array<string> = [];
		for (let i = 0; g.phase !== "over"; i++) {
			const picker = g.round!.pickerId;
			pickers.push(picker);
			g = act(g, picker, { type: "submitWord", word: `word${i}` }, ctx);
			for (const p of everyone) {
				if (p !== picker) {
					g = act(g, p, no, ctx);
				}
			}
			for (const p of everyone) {
				g = act(g, p, def(`meaning ${p}`), ctx);
			}
			g = act(g, picker, { type: "confirmMatches", entryIds: [] }, ctx);
			while (g.phase === "read") {
				g = act(g, picker, { type: "readNext", from: g.round!.readCount }, ctx);
			}
			g = revealAll(act(g, picker, { type: "closeVoting" }, ctx));
			g = act(g, picker, { type: "closeVoting" }, ctx);
			g = act(g, "a", { type: "nextRound", after: g.rounds.length }, ctx);
		}
		expect(pickers.join("")).toBe("abcdabcd");
		g = act(g, "a", { type: "addLap" }, ctx);
		g = act(g, "a", { type: "nextRound", after: 8 }, ctx);
		expect(g.phase).toBe("pick");
	});
});

describe("secrets", () => {
	it("never leaks the real definition, authors, polls or votes early", () => {
		const see = (g: Game, who: string) => JSON.stringify(viewFor(g, who, everyone));
		const r = reviewing();
		const half = act(writing(), "a", def("the smell of rain on dry ground"), ctx);
		for (const g of [half, r]) {
			expect(see(g, "b")).not.toContain("smell of rain");
		}
		// The picker sees the text of each fake, but not whose it is.
		const forPicker = viewFor(r, "a", everyone).round!;
		expect(forPicker.toReview).toHaveLength(3);
		expect(Object.keys(forPicker.toReview[0])).toEqual(["id", "text"]);
		expect(viewFor(r, "b", everyone).round!.toReview).toEqual([]);

		const v = voting(r);
		const seen = viewFor(v, "b", everyone).round!;
		expect(seen.ballot).toHaveLength(4);
		expect(Object.keys(seen.ballot[0])).toEqual(["id", "text"]);
		const voted = act(v, "c", { type: "vote", entryId: idOf(v, "b") }, ctx);
		expect(viewFor(voted, "b", everyone).round!.revealed).toEqual([]);
		expect(viewFor(voted, "b", everyone).round!.myVote).toBeNull();
	});

	it("only shows definitions that have been read out", () => {
		const g = act(reviewing(), "a", { type: "confirmMatches", entryIds: [] }, ctx);
		expect(viewFor(g, "b", everyone).round!.ballot).toHaveLength(1);
	});
});

describe("people coming and going", () => {
	it("moves on when the last person we're waiting for is skipped", () => {
		let g = run(writing(), ["a", def("x")], ["b", def("y")], ["c", def("z")]);
		g = act(g, "a", { type: "removePlayer", playerId: "d" }, ctx);
		expect(g.phase).toBe("review");
	});

	it("abandons the round if the picker leaves before writing", () => {
		const g = act(writing(), "a", { type: "removePlayer", playerId: "a" }, ctx);
		expect(g.phase).toBe("between");
		expect(g.hostId).toBe("b");
		expect(act(g, "b", { type: "nextRound", after: 0 }, ctx).round!.pickerId).toBe("b");
	});

	it("carries on without review if the picker leaves at that point", () => {
		const g = act(reviewing(), "a", { type: "removePlayer", playerId: "a" }, ctx);
		expect(g.phase).toBe("read");
		expect(act(g, "b", { type: "readNext", from: 1 }, ctx).round!.readCount).toBe(2);
	});

	it("lets latecomers in from the next round", () => {
		const g = writing();
		join(g, { id: "e", name: "Eve" });
		expect(viewFor(g, "e", everyone).round!.playing).toBe(false);
		expect(() => act(g, "e", def("hello"), ctx)).toThrow();
	});

	it("only hands over hosting when the host is gone", () => {
		expect(() => act(lobby(), "b", { type: "claimHost" }, ctx)).toThrow();
		const g = act(lobby(), "b", { type: "claimHost" }, { connected: new Set(["b"]) });
		expect(g.hostId).toBe("b");
	});
});

it("evens out punctuation and capitals", () => {
	expect(tidy("  a wet   dog ")).toBe("A wet dog.");
	expect(tidy("A wet dog...")).toBe("A wet dog.");
	expect(tidy("a dog, really?")).toBe("A dog, really?");
	expect(tidy(" . ")).toBe("");
});
