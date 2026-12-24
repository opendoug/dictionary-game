// The rules of Dictionary. No hosting or storage code belongs in this file.

export type Phase =
	| "lobby"
	| "pick" // picker is looking for a word
	| "poll" // everyone says whether they know it
	| "write" // everyone writes a definition
	| "review" // picker marks any fake that is actually correct
	| "read" // picker reads the definitions aloud, one at a time
	| "vote"
	| "reveal"
	| "funniest"
	| "between" // round finished, scores on show
	| "over";

export type PointReason = "guessed" | "fooled" | "matched" | "funniest";
export type EntryKind = "real" | "fake" | "matched";

export interface Player {
	id: string;
	name: string;
	active: boolean;
	turns: number;
}

interface Entry {
	id: string;
	authorId: string;
	text: string;
	kind: EntryKind;
}

export interface EntryRecord extends Entry {
	voters: Array<string>;
	funnyVoters: Array<string>;
	funniest: boolean;
}

export interface RoundRecord {
	id: string;
	n: number;
	word: string;
	pickerId: string;
	entries: Array<EntryRecord>;
	points: Array<{ playerId: string; reason: PointReason; n: number }>;
}

interface Round {
	id: string;
	pickerId: string;
	participants: Array<string>;
	word: string;
	rejected: Array<string>;
	poll: Record<string, boolean>;
	entries: Array<Entry>;
	ballot: Array<string>;
	readCount: number;
	votes: Record<string, string>;
	revealOrder: Array<string>;
	revealCount: number;
	/** null means "none of them made me laugh". */
	funny: Record<string, string | null>;
}

export interface Game {
	id: string;
	code: string;
	startedAt: number;
	hostId: string;
	laps: number;
	phase: Phase;
	/** In picking order once the game has started. */
	players: Array<Player>;
	round: Round | null;
	rounds: Array<RoundRecord>;
	notice: string | null;
}

export type Action =
	| { type: "start" }
	| { type: "setLaps"; laps: number }
	| { type: "submitWord"; word: string }
	| { type: "withdrawWord" }
	| { type: "answerPoll"; knows: boolean }
	| { type: "submitDefinition"; text: string }
	| { type: "closeWriting" }
	| { type: "confirmMatches"; entryIds: Array<string> }
	| { type: "readNext"; from: number }
	| { type: "vote"; entryId: string }
	| { type: "revealNext"; from: number }
	| { type: "voteFunniest"; entryId: string | null }
	| { type: "closeVoting" }
	| { type: "nextRound"; after: number }
	| { type: "addLap" }
	| { type: "endGame" }
	| { type: "claimHost" }
	| { type: "removePlayer"; playerId: string };

export class GameError extends Error {}

export const MIN_PLAYERS = 3;
export const MAX_LAPS = 10;
export const MAX_WORD = 60;
export const MAX_DEFINITION = 400;

type Random = () => number;

function must(ok: unknown, message: string): asserts ok {
	if (!ok) {
		throw new GameError(message);
	}
}

function shuffle<T>(items: Array<T>, random: Random): Array<T> {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

const squash = (text: string) => text.replaceAll(/\s+/g, " ").trim();

/** Evens out capitals and end punctuation so style can't give a definition away. */
export function tidy(text: string): string {
	const body = squash(text).replace(/[\s.,;:]+$/, "");
	if (!body) {
		return "";
	}
	const [first, ...rest] = body;
	return first.toUpperCase() + rest.join("") + (/[!?]$/.test(body) ? "" : ".");
}

export function createGame(opts: {
	code: string;
	laps: number;
	host: { id: string; name: string };
	now: number;
}): Game {
	const game: Game = {
		id: crypto.randomUUID(),
		code: opts.code,
		startedAt: opts.now,
		hostId: opts.host.id,
		laps: 1,
		phase: "lobby",
		players: [],
		round: null,
		rounds: [],
		notice: null,
	};
	setLaps(game, opts.laps);
	join(game, opts.host);
	return game;
}

function setLaps(game: Game, laps: number) {
	must(
		Number.isInteger(laps) && laps >= 1 && laps <= MAX_LAPS,
		`Choose between 1 and ${MAX_LAPS} turns each.`,
	);
	game.laps = laps;
}

const activePlayers = (game: Game) => game.players.filter((p) => p.active);
const isActive = (game: Game, id: string) => game.players.some((p) => p.id === id && p.active);
const nameOf = (game: Game, id: string) => game.players.find((p) => p.id === id)?.name ?? "Someone";

/** Adds a player, or brings one back. Newcomers mid-round play from the next round. */
export function join(game: Game, who: { id: string; name: string }) {
	const existing = game.players.find((p) => p.id === who.id);
	if (existing) {
		existing.active = true;
		existing.name = who.name;
		return;
	}
	// Someone arriving late shouldn't have to take several turns in a row to catch up.
	const others = activePlayers(game).map((p) => p.turns);
	const turns = others.length ? Math.min(...others) : 0;
	game.players.push({ ...who, active: true, turns });
}

export function nextPicker(game: Game): Player | null {
	let best: Player | null = null;
	for (const p of activePlayers(game)) {
		if (p.turns < game.laps && (!best || p.turns < best.turns)) {
			best = p;
		}
	}
	return best;
}

export function scores(game: Pick<Game, "rounds">): Record<string, number> {
	const totals: Record<string, number> = {};
	for (const round of game.rounds) {
		for (const p of round.points) {
			totals[p.playerId] = (totals[p.playerId] ?? 0) + p.n;
		}
	}
	return totals;
}

function startRound(game: Game) {
	const active = activePlayers(game);
	must(active.length >= MIN_PLAYERS, `You need at least ${MIN_PLAYERS} players.`);
	const picker = nextPicker(game);
	if (!picker) {
		game.phase = "over";
		return;
	}
	game.notice = null;
	game.phase = "pick";
	game.round = {
		id: crypto.randomUUID(),
		pickerId: picker.id,
		participants: active.map((p) => p.id),
		word: "",
		rejected: [],
		poll: {},
		entries: [],
		ballot: [],
		readCount: 0,
		votes: {},
		revealOrder: [],
		revealCount: 0,
		funny: {},
	};
}

function abandonRound(game: Game, notice: string) {
	game.round = null;
	game.phase = "between";
	game.notice = notice;
}

const fakesOn = (round: Round) => round.entries.filter((e) => e.kind === "fake");
const inRound = (game: Game, round: Round) => round.participants.filter((id) => isActive(game, id));

function voters(game: Game, round: Round) {
	const matched = new Set(round.entries.filter((e) => e.kind === "matched").map((e) => e.authorId));
	return inRound(game, round).filter((id) => id !== round.pickerId && !matched.has(id));
}

/** Everyone, including the picker, as long as there is a fake to laugh at. */
function funnyVoters(game: Game, round: Round) {
	return fakesOn(round).length ? inRound(game, round) : [];
}

/** Voting for your own fake is a bluff to lure others. It never counts as fooling anyone. */
export const fooledBy = (entry: { authorId: string; voters: Array<string> }) =>
	entry.voters.filter((id) => id !== entry.authorId);

/** Who the game is waiting for right now. */
export function pending(game: Game): Array<string> {
	const round = game.round;
	if (!round) {
		return [];
	}
	switch (game.phase) {
		case "poll":
			return inRound(game, round).filter((id) => id !== round.pickerId && !(id in round.poll));
		case "write":
			return inRound(game, round).filter((id) => !round.entries.some((e) => e.authorId === id));
		case "vote":
			return voters(game, round).filter((id) => !(id in round.votes));
		case "funniest":
			return funnyVoters(game, round).filter((id) => !(id in round.funny));
		default:
			return [];
	}
}

function startReading(game: Game, round: Round, random: Random) {
	round.ballot = shuffle(
		round.entries.filter((e) => e.kind !== "matched").map((e) => e.id),
		random,
	);
	if (fakesOn(round).length === 0) {
		startReveal(game, round); // every fake was correct, so there's nothing to vote on
		return;
	}
	round.readCount = 1;
	game.phase = "read";
}

function startReveal(game: Game, round: Round) {
	const count = (id: string) => Object.values(round.votes).filter((v) => v === id).length;
	const fakes = round.ballot
		.filter((id) => round.entries.find((e) => e.id === id)?.kind === "fake")
		.sort((a, b) => count(a) - count(b));
	const real = round.entries.find((e) => e.kind === "real")!;
	round.revealOrder = [...fakes, real.id];
	round.revealCount = 0;
	game.phase = "reveal";
}

function finishRound(game: Game, round: Round) {
	const laughs = (id: string) => Object.keys(round.funny).filter((p) => round.funny[p] === id);
	const mostLaughs = Math.max(0, ...fakesOn(round).map((e) => laughs(e.id).length));
	const order = [
		...round.revealOrder,
		...round.entries.filter((e) => e.kind === "matched").map((e) => e.id),
	];
	const entries = order.map((id): EntryRecord => {
		const entry = round.entries.find((e) => e.id === id)!;
		const funny = laughs(id);
		return {
			...entry,
			voters: Object.keys(round.votes).filter((p) => round.votes[p] === id),
			funnyVoters: funny,
			funniest: mostLaughs > 0 && funny.length === mostLaughs,
		};
	});

	const points: RoundRecord["points"] = [];
	for (const e of entries) {
		if (e.kind === "real") {
			for (const id of e.voters) {
				points.push({ playerId: id, reason: "guessed", n: 1 });
			}
		}
		if (e.kind === "fake" && fooledBy(e).length) {
			points.push({ playerId: e.authorId, reason: "fooled", n: fooledBy(e).length });
		}
		if (e.kind === "matched") {
			points.push({ playerId: e.authorId, reason: "matched", n: 1 });
		}
		if (e.funniest) {
			points.push({ playerId: e.authorId, reason: "funniest", n: 1 });
		}
	}

	game.rounds.push({
		id: round.id,
		n: game.rounds.length + 1,
		word: round.word,
		pickerId: round.pickerId,
		entries,
		points,
	});
	const picker = game.players.find((p) => p.id === round.pickerId);
	if (picker) {
		picker.turns++;
	}
	game.round = null;
	game.phase = "between";
	game.notice = null;
}

/** Moves the game along once nobody is left to wait for. */
function settle(game: Game, random: Random) {
	const round = game.round;
	if (!round) {
		return;
	}
	const waiting = pending(game).length > 0;
	if (game.phase === "poll" && !waiting) {
		if (Object.values(round.poll).some(Boolean)) {
			round.rejected.push(round.word);
			round.word = "";
			round.poll = {};
			game.phase = "pick";
		} else {
			game.phase = "write";
		}
	} else if (game.phase === "write" && !waiting) {
		game.phase = "review";
	} else if (game.phase === "vote" && !waiting) {
		startReveal(game, round);
	} else if (game.phase === "funniest" && !waiting) {
		finishRound(game, round);
	}
	// Nobody else may see the fakes early, so a missing picker means no matches are marked.
	if (game.phase === "review" && !isActive(game, round.pickerId)) {
		startReading(game, round, random);
	}
}

function removePlayer(game: Game, id: string) {
	const player = game.players.find((p) => p.id === id);
	must(player, "That player isn't in this game.");
	if (game.phase === "lobby") {
		game.players = game.players.filter((p) => p.id !== id);
	} else {
		player.active = false;
	}

	if (game.hostId === id) {
		const heir = activePlayers(game)[0];
		if (heir) {
			game.hostId = heir.id;
		}
	}

	const round = game.round;
	if (!round || !["pick", "poll", "write"].includes(game.phase)) {
		return;
	}
	const hasReal = round.entries.some((e) => e.kind === "real");
	if (id === round.pickerId && !hasReal) {
		abandonRound(game, `${player.name} left before the round got going.`);
	} else if (inRound(game, round).length < MIN_PLAYERS && fakesOn(round).length < 2) {
		abandonRound(game, "Not enough players were left to finish that round.");
	}
}

export interface Context {
	connected: ReadonlySet<string>;
	random?: Random;
}

/** Applies one player's action to the game, or throws a GameError and changes nothing. */
export function act(current: Game, me: string, action: Action, ctx: Context): Game {
	const game = structuredClone(current);
	const random = ctx.random ?? Math.random;
	const round = game.round;
	const isHost = game.hostId === me;
	const isPicker = round?.pickerId === me;
	must(isActive(game, me), "You're not in this game right now.");

	const inPhase = (...phases: Array<Phase>) =>
		must(phases.includes(game.phase), "The game has already moved on.");
	const hostOnly = () => must(isHost, "Only the host can do that.");
	const pickerOnly = () => must(isPicker, "Only this round's picker can do that.");
	const playingRound = () =>
		must(round?.participants.includes(me), "You'll join in from the next round.");

	switch (action.type) {
		case "start":
			inPhase("lobby");
			hostOnly();
			must(game.players.length >= MIN_PLAYERS, `You need at least ${MIN_PLAYERS} players.`);
			game.players = shuffle(game.players, random);
			startRound(game);
			break;

		case "setLaps":
			inPhase("lobby");
			hostOnly();
			setLaps(game, action.laps);
			break;

		case "submitWord": {
			inPhase("pick");
			pickerOnly();
			const word = squash(action.word);
			must(word, "Type a word first.");
			must(word.length <= MAX_WORD, "That word is too long.");
			const same = (w: string) => w.toLowerCase() === word.toLowerCase();
			must(!round!.rejected.some(same), "Someone already knew that one.");
			must(!game.rounds.some((r) => same(r.word)), "You've already played that word.");
			round!.word = word;
			round!.poll = {};
			game.phase = "poll";
			break;
		}

		case "withdrawWord":
			inPhase("poll");
			pickerOnly();
			round!.word = "";
			round!.poll = {};
			game.phase = "pick";
			break;

		case "answerPoll":
			inPhase("poll");
			playingRound();
			must(!isPicker, "You picked the word!");
			round!.poll[me] = action.knows === true;
			break;

		case "submitDefinition": {
			inPhase("write");
			playingRound();
			const text = tidy(action.text);
			must(text, "Write a definition first.");
			must(text.length <= MAX_DEFINITION, "That definition is too long.");
			const mine = round!.entries.find((e) => e.authorId === me);
			if (mine) {
				mine.text = text;
			} else {
				round!.entries.push({
					id: crypto.randomUUID(),
					authorId: me,
					text,
					kind: isPicker ? "real" : "fake",
				});
			}
			break;
		}

		case "closeWriting":
			inPhase("write");
			must(isPicker || isHost, "Only the picker or host can do that.");
			must(
				round!.entries.some((e) => e.kind === "real"),
				"The real definition isn't in yet.",
			);
			must(fakesOn(round!).length >= 2, "Wait for at least two fake definitions.");
			game.phase = "review";
			break;

		case "confirmMatches":
			inPhase("review");
			pickerOnly();
			for (const id of action.entryIds) {
				const entry = fakesOn(round!).find((e) => e.id === id);
				must(entry, "That definition can't be marked.");
				entry.kind = "matched";
			}
			startReading(game, round!, random);
			break;

		case "readNext":
			inPhase("read");
			must(isPicker || isHost, "Only the picker or host can do that.");
			must(action.from === round!.readCount, "The game has already moved on.");
			if (round!.readCount < round!.ballot.length) {
				round!.readCount++;
			} else {
				game.phase = "vote";
			}
			break;

		case "vote": {
			inPhase("vote");
			must(voters(game, round!).includes(me), "You're sitting this vote out.");
			const entry = round!.entries.find((e) => e.id === action.entryId);
			must(entry && round!.ballot.includes(entry.id), "That isn't on the ballot.");
			round!.votes[me] = entry.id;
			break;
		}

		case "revealNext":
			inPhase("reveal");
			must(isPicker || isHost, "Only the picker or host can do that.");
			must(action.from === round!.revealCount, "The game has already moved on.");
			if (round!.revealCount < round!.revealOrder.length) {
				round!.revealCount++;
			} else {
				game.phase = "funniest";
			}
			break;

		case "voteFunniest": {
			inPhase("funniest");
			must(funnyVoters(game, round!).includes(me), "You're sitting this vote out.");
			if (action.entryId !== null) {
				const entry = fakesOn(round!).find((e) => e.id === action.entryId);
				must(entry, "Only fake definitions can win funniest.");
			}
			round!.funny[me] = action.entryId;
			break;
		}

		case "closeVoting":
			inPhase("vote", "funniest");
			must(isPicker || isHost, "Only the picker or host can do that.");
			if (game.phase === "vote") {
				startReveal(game, round!);
			} else {
				finishRound(game, round!);
			}
			break;

		case "nextRound":
			inPhase("between");
			must(isHost || game.rounds.at(-1)?.pickerId === me, "Only the host can do that.");
			must(action.after === game.rounds.length, "The game has already moved on.");
			if (nextPicker(game)) {
				startRound(game);
			} else {
				game.phase = "over";
			}
			break;

		case "addLap":
			inPhase("between", "over");
			hostOnly();
			setLaps(game, game.laps + 1);
			game.phase = "between";
			break;

		case "endGame":
			hostOnly();
			must(game.phase !== "lobby", "The game hasn't started.");
			game.round = null;
			game.notice = null;
			game.phase = "over";
			break;

		case "claimHost":
			must(!ctx.connected.has(game.hostId), "The host is still here.");
			game.hostId = me;
			break;

		case "removePlayer":
			must(isHost || action.playerId === me, "Only the host can do that.");
			removePlayer(game, action.playerId);
			break;

		default:
			throw new GameError("Unknown action.");
	}
	settle(game, random);
	return game;
}

export type View = ReturnType<typeof viewFor>;

/** What one player is allowed to see. Anything secret must be left out here. */
export function viewFor(game: Game, me: string, connected: ReadonlySet<string>) {
	const totals = scores(game);
	const round = game.round;
	const isPicker = round?.pickerId === me;
	const mine = round?.entries.find((e) => e.authorId === me);
	const entry = (id: string) => round!.entries.find((e) => e.id === id)!;

	const reveal = (e: Entry) => ({
		id: e.id,
		text: e.text,
		kind: e.kind,
		authorId: e.authorId,
		voters: Object.keys(round!.votes).filter((p) => round!.votes[p] === e.id),
	});
	const allRevealed =
		game.phase === "funniest" ||
		(game.phase === "reveal" && round!.revealCount === round!.revealOrder.length);

	return {
		id: game.id,
		code: game.code,
		me,
		phase: game.phase,
		hostId: game.hostId,
		laps: game.laps,
		notice: game.notice,
		pending: pending(game),
		nextPickerId: nextPicker(game)?.id ?? null,
		players: game.players.map((p) => ({
			id: p.id,
			name: p.name,
			active: p.active,
			connected: connected.has(p.id),
			score: totals[p.id] ?? 0,
		})),
		rounds: game.rounds,
		round: round && {
			id: round.id,
			n: game.rounds.length + 1,
			pickerId: round.pickerId,
			pickerName: nameOf(game, round.pickerId),
			playing: round.participants.includes(me),
			word: round.word,
			rejected: round.rejected,
			myPoll: round.poll[me] ?? null,
			myText: mine?.text ?? null,
			myEntryId: mine?.id ?? null,
			iMatched: mine?.kind === "matched",
			fakesIn: fakesOn(round).length,
			realIn: round.entries.some((e) => e.kind === "real"),
			// Sorted by random id, so the picker can't tell who wrote what.
			toReview:
				game.phase === "review" && isPicker
					? fakesOn(round)
							.map((e) => ({ id: e.id, text: e.text }))
							.sort((a, b) => a.id.localeCompare(b.id))
					: [],
			ballotSize: round.ballot.length,
			readCount: round.readCount,
			ballot: round.ballot.slice(0, round.readCount).map((id) => ({ id, text: entry(id).text })),
			myVote: round.votes[me] ?? null,
			revealCount: round.revealCount,
			revealTotal: round.revealOrder.length,
			revealed: round.revealOrder.slice(0, round.revealCount).map((id) => reveal(entry(id))),
			matched: allRevealed ? round.entries.filter((e) => e.kind === "matched").map(reveal) : [],
			funnyVoted: me in round.funny,
			myFunny: round.funny[me] ?? null,
		},
	};
}
