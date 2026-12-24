import type { ArchivedGame, Member } from "../src/archive.ts";
import { fooledBy } from "../src/engine.ts";

/** Called whenever the server says the passcode is needed again. */
export const session = { onSignedOut: () => {} };

export async function api<T>(path: string, body?: unknown): Promise<T> {
	const response = await fetch(`/api${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: body === undefined ? {} : { "Content-Type": "application/json" },
		body: body === undefined ? null : JSON.stringify(body),
	}).catch(() => {
		throw new Error("Can't reach the game. Check your connection.");
	});
	const data: unknown = await response.json().catch(() => null);
	if (response.status === 401 && path !== "/login") {
		session.onSignedOut();
	}
	if (!response.ok) {
		throw new Error((data as { error?: string } | null)?.error ?? "Something went wrong.");
	}
	return data as T;
}

export const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : "Something went wrong.";

// Who's playing. Kept per tab, so several people can play on one computer,
// with the last choice remembered on the device as a suggestion.
const parseMember = (json: string | null) => (json ? (JSON.parse(json) as Member) : null);

export const identity = {
	current: () => parseMember(sessionStorage.getItem("me")),
	suggested: () => parseMember(localStorage.getItem("me")),
	set(member: Member) {
		sessionStorage.setItem("me", JSON.stringify(member));
		localStorage.setItem("me", JSON.stringify(member));
	},
	clear: () => {
		sessionStorage.removeItem("me");
	},
};

export function go(path: string) {
	history.pushState(null, "", path);
	dispatchEvent(new PopStateEvent("popstate"));
	scrollTo(0, 0);
}

export const longDate = (time: number) =>
	new Date(time).toLocaleDateString(undefined, {
		day: "numeric",
		month: "long",
		year: "numeric",
	});

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function listNames(names: Array<string>) {
	if (names.length < 3) {
		return names.join(" and ");
	}
	return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

// Exporting

export interface Keepsake {
	id: string;
	word: string;
	real: string;
	text: string;
	author: string;
	matched: boolean;
	votes: number;
	funniest: boolean;
	stars: number;
}

export function keepsakesOf(game: ArchivedGame): Array<Keepsake> {
	const name = (id: string) => game.players.find((p) => p.id === id)?.name ?? "Someone";
	return game.rounds.flatMap((round) => {
		const real = round.entries.find((e) => e.kind === "real")?.text ?? "";
		return round.entries
			.filter((e) => e.kind !== "real")
			.map((e) => ({
				id: e.id,
				word: round.word,
				real,
				text: e.text,
				author: name(e.authorId),
				matched: e.kind === "matched",
				votes: fooledBy(e).length,
				funniest: e.funniest,
				stars: game.stars[e.id]?.length ?? 0,
			}));
	});
}

export function keepsakeNotes(k: Keepsake) {
	const notes: Array<string> = [];
	if (k.matched) {
		notes.push("actually correct");
	}
	if (k.votes) {
		notes.push(`fooled ${k.votes}`);
	}
	if (k.funniest) {
		notes.push("voted funniest");
	}
	return notes;
}

export function asText(title: string, keepsakes: Array<Keepsake>) {
	const lines = [title];
	let heading = "";
	for (const k of keepsakes) {
		const next = `${k.word}\n${k.real}`;
		if (next !== heading) {
			lines.push("", k.word.toUpperCase(), `Real definition: ${k.real}`);
			heading = next;
		}
		const notes = keepsakeNotes(k);
		lines.push(`• “${k.text}” — ${k.author}${notes.length ? ` (${notes.join(", ")})` : ""}`);
	}
	return `${lines.join("\n")}\n`;
}

export function download(title: string, text: string) {
	const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `${title.replaceAll(/[^\p{L}\p{N}]+/gu, "-")}.txt`;
	link.click();
	setTimeout(() => {
		URL.revokeObjectURL(url);
	}, 1000);
}
