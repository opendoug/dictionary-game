import { useEffect, useState } from "preact/hooks";
import type { ArchivedGame } from "../src/archive.ts";
import { api, messageOf } from "./lib.ts";

/** Loads a game from the archive, along with a way to star its definitions. */
export function useArchivedGame(id: string, me: string, version = 0) {
	const [game, setGame] = useState<ArchivedGame | null>(null);
	const [error, setError] = useState("");

	useEffect(() => {
		let current = true;
		api<ArchivedGame>(`/archive/games/${id}`).then(
			(loaded) => {
				if (current) {
					setGame(loaded);
				}
			},
			(error_: unknown) => {
				if (current) {
					setError(messageOf(error_));
				}
			},
		);
		return () => {
			current = false;
		};
	}, [id, version]);

	const starred = (entryId: string) => game?.stars[entryId]?.includes(me) === true;
	const mark = (entryId: string, on: boolean) => {
		setGame((g) => {
			if (!g) {
				return g;
			}
			const others = (g.stars[entryId] ?? []).filter((m) => m !== me);
			return { ...g, stars: { ...g.stars, [entryId]: on ? [...others, me] : others } };
		});
	};
	const toggleStar = (entryId: string) => {
		const on = !starred(entryId);
		mark(entryId, on);
		setError("");
		api("/stars", { entryId, playerId: me, on }).catch((error_: unknown) => {
			mark(entryId, !on);
			setError(messageOf(error_));
		});
	};
	return { game, error, starred, toggleStar };
}
