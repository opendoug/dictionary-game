import { useEffect, useState } from "preact/hooks";
import type { FoundEntry, GameSummary, Member } from "../src/archive.ts";
import { Keepsakes } from "./keepsakes.tsx";
import { api, go, keepsakesOf, longDate, messageOf, plural } from "./lib.ts";
import type { Keepsake } from "./lib.ts";
import { useArchivedGame } from "./stars.ts";

function useLoaded<T>(path: string) {
	const [data, setData] = useState<T | null>(null);
	const [error, setError] = useState("");
	useEffect(() => {
		let current = true;
		setError("");
		api<T>(path).then(
			(loaded) => {
				if (current) {
					setData(loaded);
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
	}, [path]);
	return { data, error };
}

const toKeepsake = (e: FoundEntry): Keepsake => ({ ...e, matched: e.kind === "matched" });

const TABS = { games: "Games", hall: "Hall of Fame", search: "Search" };
type Tab = keyof typeof TABS;

export function Archive() {
	const [tab, setTab] = useState<Tab>("games");
	return (
		<main>
			<h1>Family archive</h1>
			<div class="tabs" role="tablist">
				{(Object.keys(TABS) as Array<Tab>).map((t) => (
					<button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
						{TABS[t]}
					</button>
				))}
			</div>
			{tab === "games" && <Games />}
			{tab === "hall" && <Hall />}
			{tab === "search" && <Search />}
		</main>
	);
}

function Games() {
	const { data, error } = useLoaded<Array<GameSummary>>("/archive");
	if (error) {
		return <p class="error">{error}</p>;
	}
	if (data?.length === 0) {
		return <p class="quiet">Every game you play is saved here after its first round.</p>;
	}
	return (
		<ul class="games">
			{data?.map((g) => (
				<li key={g.id}>
					<button onClick={() => go(`/archive/${g.id}`)}>
						<strong>{longDate(g.startedAt)}</strong>
						<span class="word">{g.words.join(", ")}</span>
						<small>
							{g.players.map((p) => `${p.name} ${p.score}`).join(" · ")}
							{!g.finished && " · unfinished"}
						</small>
					</button>
				</li>
			))}
		</ul>
	);
}

function Hall() {
	const { data, error } = useLoaded<Array<FoundEntry>>("/archive/hall");
	if (error) {
		return <p class="error">{error}</p>;
	}
	if (data?.length === 0) {
		return <p class="quiet">Definitions get in by being starred or voted funniest of the round.</p>;
	}
	return data && <Keepsakes title="Dictionary Hall of Fame" items={data.map(toKeepsake)} />;
}

function Search() {
	const members = useLoaded<Array<Member>>("/members");
	const [query, setQuery] = useState("");
	const [player, setPlayer] = useState("");
	const [path, setPath] = useState("/archive/search");
	useEffect(() => {
		const timer = setTimeout(() => {
			setPath(`/archive/search?${new URLSearchParams({ q: query, player })}`);
		}, 250);
		return () => clearTimeout(timer);
	}, [query, player]);
	const { data, error } = useLoaded<Array<FoundEntry>>(path);
	return (
		<>
			<div class="search">
				<label>
					Word or phrase
					<input type="search" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
				</label>
				<label>
					Written by
					<select value={player} onChange={(e) => setPlayer(e.currentTarget.value)}>
						<option value="">Anyone</option>
						{members.data?.map((m) => (
							<option key={m.id} value={m.id}>
								{m.name}
							</option>
						))}
					</select>
				</label>
			</div>
			{error && <p class="error">{error}</p>}
			{data && (
				<>
					<p class="quiet">{plural(data.length, "definition")}</p>
					<Keepsakes title="Dictionary favorites" items={data.map(toKeepsake)} />
				</>
			)}
		</>
	);
}

export function GameRecordPage({ id, me }: { id: string; me: Member }) {
	const { game, error, starred, toggleStar } = useArchivedGame(id, me.id);
	return (
		<main>
			<button class="link back" onClick={() => go("/archive")}>
				Back to the archive
			</button>
			{error && <p class="error">{error}</p>}
			{game && (
				<>
					<h1>{longDate(game.startedAt)}</h1>
					<ol class="scores">
						{game.players.map((p) => (
							<li key={p.id}>
								<span>{p.name}</span>
								<b>{p.score}</b>
							</li>
						))}
					</ol>
					<Keepsakes
						title={`Dictionary, ${longDate(game.startedAt)}`}
						items={keepsakesOf(game)}
						starred={starred}
						onStar={toggleStar}
					/>
				</>
			)}
		</main>
	);
}
