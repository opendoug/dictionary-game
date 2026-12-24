// Shapes shared by the family archive and the screens that show it.
import type { EntryKind, RoundRecord } from "./engine.ts";

export interface Member {
	id: string;
	name: string;
}

export interface GameRecord {
	id: string;
	code: string;
	startedAt: number;
	finished: boolean;
	players: Array<{ id: string; name: string; score: number }>;
	rounds: Array<RoundRecord>;
}

export interface GameSummary {
	id: string;
	startedAt: number;
	finished: boolean;
	players: GameRecord["players"];
	words: Array<string>;
}

export interface ArchivedGame extends GameRecord {
	/** Entry id to the players who starred it. */
	stars: Record<string, Array<string>>;
}

export interface FoundEntry {
	id: string;
	gameId: string;
	startedAt: number;
	word: string;
	real: string;
	text: string;
	kind: EntryKind;
	author: string;
	votes: number;
	laughs: number;
	funniest: boolean;
	stars: number;
}
