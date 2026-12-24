import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import qrcode from "qrcode-generator";
import type { Member } from "../src/archive.ts";
import { fooledBy, MAX_DEFINITION, MAX_LAPS, MAX_WORD, MIN_PLAYERS } from "../src/engine.ts";
import type { RoundRecord, View } from "../src/engine.ts";
import { Keepsakes, Star } from "./keepsakes.tsx";
import { go, keepsakesOf, listNames, longDate, plural } from "./lib.ts";
import { useGame } from "./socket.ts";
import type { Send } from "./socket.ts";
import { useArchivedGame } from "./stars.ts";

type Round = NonNullable<View["round"]>;
interface PhaseProps {
	view: View;
	round: Round;
	send: Send;
	/** The person choosing the word this round. */
	isPicker: boolean;
	/** Whether this person can stop waiting for stragglers: the picker or the host. */
	canDrive: boolean;
	/** Whether this person does the reading out. The host steps in if the picker is away. */
	reads: boolean;
}

const nameIn = (view: View, id: string) => view.players.find((p) => p.id === id)?.name ?? "Someone";

export function GamePage(props: { code: string; me: Member; onSwitchPlayer: () => void }) {
	const { view, status, error, send } = useGame(props.code, props.me.id);

	if (status === "missing" || status === "removed") {
		return (
			<main>
				<h1>{status === "missing" ? `No game called ${props.code}` : "You've left this game"}</h1>
				<p>
					{status === "missing"
						? "Check the code with whoever started the game."
						: "You can join again any time with the same code."}
				</p>
				<button class="primary" onClick={() => go("/")}>
					Back to the start
				</button>
			</main>
		);
	}
	if (!view) {
		return (
			<main>
				<p class="quiet">Opening game {props.code}…</p>
			</main>
		);
	}

	const { round, phase } = view;
	const active = view.players.find((p) => p.id === view.me)?.active;
	const isPicker = round?.pickerId === view.me;
	const picker = view.players.find((p) => p.id === round?.pickerId);
	const pickerHere = picker?.active === true && picker.connected;
	const phaseProps = round && {
		view,
		round,
		send,
		isPicker,
		canDrive: isPicker || view.hostId === view.me,
		reads: isPicker || (view.hostId === view.me && !pickerHere),
	};

	return (
		<>
			<header class="cover">
				<button class="title" onClick={() => go("/")}>
					Dictionary
				</button>
				<span class="tab">
					{view.code}
					<small>{round ? `Round ${round.n}` : props.me.name}</small>
				</span>
			</header>
			{status === "connecting" && (
				<p class="banner" role="status">
					Reconnecting…
				</p>
			)}
			<div class="table">
				<main>
					{error && (
						<p class="error" role="alert">
							{error}
						</p>
					)}
					{!active && phase !== "over" ? (
						<>
							<h1>You're sitting out</h1>
							<p>The game is carrying on without you.</p>
							<button class="primary" onClick={() => send({ type: "rejoin" })}>
								Join back in
							</button>
						</>
					) : phase === "lobby" ? (
						<Lobby view={view} send={send} onSwitchPlayer={props.onSwitchPlayer} />
					) : phase === "between" ? (
						<Between view={view} send={send} />
					) : phase === "over" ? (
						<Over view={view} send={send} />
					) : phaseProps && !phaseProps.round.playing ? (
						<>
							<h1>You're in from the next round</h1>
							<p>{phaseProps.round.pickerName} has this one under way.</p>
						</>
					) : (
						phaseProps && <CurrentPhase {...phaseProps} />
					)}
				</main>
				{phase !== "lobby" && <Players view={view} send={send} />}
			</div>
		</>
	);
}

function CurrentPhase(props: PhaseProps) {
	switch (props.view.phase) {
		case "pick":
			return <Pick {...props} />;
		case "poll":
			return <Poll {...props} />;
		case "write":
			return <Write key={props.round.id} {...props} />;
		case "review":
			return <Review {...props} />;
		case "read":
			return <Read {...props} />;
		case "vote":
			return <Vote {...props} />;
		case "reveal":
			return <Reveal {...props} />;
		case "funniest":
			return <Funniest {...props} />;
		default:
			return null;
	}
}

// Small pieces

/** A button that asks for a second tap before doing something hard to undo. */
function Confirm(props: { label: string; sure: string; onConfirm: () => void }) {
	const [armed, setArmed] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setArmed(false), 4000);
		return () => clearTimeout(timer);
	}, [armed]);
	return (
		<button
			class={`link ${armed ? "danger" : ""}`}
			onClick={() => {
				if (armed) {
					props.onConfirm();
				}
				setArmed(!armed);
			}}
		>
			{armed ? props.sure : props.label}
		</button>
	);
}

function Waiting({ view }: { view: View }) {
	if (!view.pending.length) {
		return null;
	}
	const names = view.pending.map((id) => (id === view.me ? "you" : nameIn(view, id)));
	return (
		<p class="waiting" role="status">
			Waiting for {listNames(names)}
		</p>
	);
}

function Word({ children, note }: { children: ComponentChildren; note?: string }) {
	return (
		<div class="headword big">
			<h1 class="word">{children}</h1>
			{note && <p>{note}</p>}
		</div>
	);
}

function Lobby(props: { view: View; send: Send; onSwitchPlayer: () => void }) {
	const { view, send } = props;
	const isHost = view.hostId === view.me;
	const hostHere = view.players.find((p) => p.id === view.hostId)?.connected;
	const link = `${location.origin}/g/${view.code}`;
	const [copied, setCopied] = useState("");
	const qr = useMemo(() => {
		const code = qrcode(0, "M");
		code.addData(link);
		code.make();
		return code.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
	}, [link]);
	const invite = async () => {
		try {
			if ("share" in navigator) {
				await navigator.share({ title: "Dictionary", url: link });
			} else {
				await (navigator as Navigator).clipboard.writeText(link);
				setCopied("Link copied.");
			}
		} catch (error) {
			if (!(error instanceof DOMException && error.name === "AbortError")) {
				setCopied(link);
			}
		}
	};
	const missing = MIN_PLAYERS - view.players.length;
	return (
		<>
			<div class="invite">
				<div>
					<h1 class="room-code">{view.code}</h1>
					<p>Scan the square, or go to {location.host} and enter this code.</p>
					<button onClick={() => void invite()}>Send the link</button>
					<p role="status">{copied}</p>
				</div>
				<div
					class="qr"
					role="img"
					aria-label={`QR code for ${link}`}
					dangerouslySetInnerHTML={{ __html: qr }}
				/>
			</div>
			<h2>{plural(view.players.length, "player")}</h2>
			<ul class="people">
				{view.players.map((p) => (
					<li key={p.id} class={p.connected ? "" : "away"}>
						<span>
							{p.name}
							{p.id === view.hostId && <small> host</small>}
						</span>
						{isHost && p.id !== view.me && (
							<Confirm
								label="Remove"
								sure="Tap to remove"
								onConfirm={() => send({ type: "removePlayer", playerId: p.id })}
							/>
						)}
					</li>
				))}
			</ul>
			{isHost ? (
				<>
					<div class="stepper">
						<button
							aria-label="Fewer turns"
							disabled={view.laps <= 1}
							onClick={() => send({ type: "setLaps", laps: view.laps - 1 })}
						>
							−
						</button>
						<span>Everyone picks {plural(view.laps, "word")}</span>
						<button
							aria-label="More turns"
							disabled={view.laps >= MAX_LAPS}
							onClick={() => send({ type: "setLaps", laps: view.laps + 1 })}
						>
							+
						</button>
					</div>
					<button class="primary" disabled={missing > 0} onClick={() => send({ type: "start" })}>
						{missing > 0 ? `Waiting for ${missing} more` : "Everyone's in. Start"}
					</button>
				</>
			) : (
				<>
					<p class="waiting">
						{nameIn(view, view.hostId)} will start the game. Everyone picks{" "}
						{plural(view.laps, "word")}.
					</p>
					{!hostHere && (
						<button onClick={() => send({ type: "claimHost" })}>Take over as host</button>
					)}
					<button class="link" onClick={props.onSwitchPlayer}>
						I'm not {nameIn(view, view.me)}
					</button>
				</>
			)}
		</>
	);
}

function Pick({ round, send, isPicker }: PhaseProps) {
	const [word, setWord] = useState("");
	const last = round.rejected.at(-1);
	if (!isPicker) {
		return (
			<>
				<h1>{round.pickerName} is hunting for a word</h1>
				{last && <p>Somebody knew “{last}”, so it's back to the dictionary.</p>}
			</>
		);
	}
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				send({ type: "submitWord", word });
			}}
		>
			<h1>{last ? "Find another word" : "Your turn to pick"}</h1>
			<p>
				{last
					? `Somebody knew “${last}”.`
					: "Find a word in the dictionary that you think nobody knows."}
			</p>
			<label>
				The word
				<input
					class="word-input"
					maxLength={MAX_WORD}
					autocomplete="off"
					autocapitalize="off"
					value={word}
					onInput={(e) => setWord(e.currentTarget.value)}
				/>
			</label>
			<button class="primary" disabled={!word.trim()}>
				Ask if anyone knows it
			</button>
		</form>
	);
}

function Poll({ view, round, send, isPicker }: PhaseProps) {
	if (isPicker) {
		return (
			<>
				<Word note="Does anyone know it? They're answering in private.">{round.word}</Word>
				<Waiting view={view} />
				<button class="link" onClick={() => send({ type: "withdrawWord" })}>
					Choose a different word
				</button>
			</>
		);
	}
	return (
		<>
			<Word note="Do you know what this means? Only the game sees your answer.">{round.word}</Word>
			<div class="row even">
				<button
					aria-pressed={round.myPoll === false}
					onClick={() => send({ type: "answerPoll", knows: false })}
				>
					Never heard of it
				</button>
				<button
					aria-pressed={round.myPoll === true}
					onClick={() => send({ type: "answerPoll", knows: true })}
				>
					I know it
				</button>
			</div>
			{round.myPoll !== null && <Waiting view={view} />}
		</>
	);
}

function Write({ view, round, send, isPicker, canDrive }: PhaseProps) {
	const key = `draft:${round.id}`;
	const [text, setText] = useState(sessionStorage.getItem(key) ?? round.myText ?? "");
	const [editing, setEditing] = useState(round.myText === null);
	useEffect(() => {
		if (round.myText !== null) {
			setEditing(false);
		}
	}, [round.myText]);

	return (
		<>
			<Word
				note={
					isPicker
						? "Nobody knows it. Copy out the real definition."
						: "Make up a definition. Fool them, or make them laugh."
				}
			>
				{round.word}
			</Word>
			{editing ? (
				<form
					class="slip"
					onSubmit={(e) => {
						e.preventDefault();
						send({ type: "submitDefinition", text });
						if (round.myText !== null) {
							setEditing(false);
						}
					}}
				>
					<label>
						{isPicker ? "The real definition" : "Your definition"}
						<textarea
							rows={4}
							maxLength={MAX_DEFINITION}
							value={text}
							onInput={(e) => {
								setText(e.currentTarget.value);
								sessionStorage.setItem(key, e.currentTarget.value);
							}}
						/>
					</label>
					<button class="primary" disabled={!text.trim()}>
						Hand it in
					</button>
				</form>
			) : (
				<>
					<div class="slip">
						<p class="def">{round.myText}</p>
						<button class="link" onClick={() => setEditing(true)}>
							Change it
						</button>
					</div>
					<Waiting view={view} />
				</>
			)}
			{canDrive && round.realIn && round.fakesIn >= 2 && (
				<Confirm
					label="Carry on without the rest"
					sure="Tap again to stop waiting"
					onConfirm={() => send({ type: "closeWriting" })}
				/>
			)}
		</>
	);
}

function Review({ round, send, isPicker }: PhaseProps) {
	const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
	if (!isPicker) {
		return (
			<>
				<Word>{round.word}</Word>
				<p class="waiting">The slips are in. {round.pickerName} is checking them.</p>
			</>
		);
	}
	const toggle = (id: string) => {
		const next = new Set(marked);
		if (!next.delete(id)) {
			next.add(id);
		}
		setMarked(next);
	};
	return (
		<>
			<Word>{round.word}</Word>
			<div class="slip real">
				<small>The real definition</small>
				<p class="def">{round.myText}</p>
			</div>
			<h2>Did anyone get it right by accident?</h2>
			<p>
				Tick a definition only if reading it would tell you what the word really means. Being on the
				same subject isn't enough.
			</p>
			<ul class="slips">
				{round.toReview.map((e) => (
					<li key={e.id}>
						<label class="slip check">
							<input type="checkbox" checked={marked.has(e.id)} onChange={() => toggle(e.id)} />
							<span class="def">{e.text}</span>
						</label>
					</li>
				))}
			</ul>
			<button
				class="primary"
				onClick={() => send({ type: "confirmMatches", entryIds: [...marked] })}
			>
				{marked.size ? `Count ${marked.size} as correct and shuffle` : "None are correct. Shuffle"}
			</button>
		</>
	);
}

function Matched({ round }: { round: Round }) {
	return round.iMatched ? (
		<p class="stamp">
			You wrote the actual definition! That's a point, and you sit out this vote. Keep it to
			yourself for now.
		</p>
	) : null;
}

function Read({ round, send, isPicker, reads }: PhaseProps) {
	const latest = round.ballot.at(-1);
	const more = round.readCount < round.ballotSize;
	return (
		<>
			<Word note={isPicker ? "Read each one aloud." : `${round.pickerName} is reading them out.`}>
				{round.word}
			</Word>
			<Matched round={round} />
			<p class="count">
				{round.readCount} of {round.ballotSize}
			</p>
			<div class="slip featured" key={latest?.id} aria-live="polite">
				<p class="def">{latest?.text}</p>
			</div>
			{reads && (
				<button class="primary" onClick={() => send({ type: "readNext", from: round.readCount })}>
					{more ? "Next definition" : "Open the voting"}
				</button>
			)}
		</>
	);
}

function CloseVoting({ view, send, canDrive }: PhaseProps) {
	return canDrive && view.pending.length > 0 ? (
		<Confirm
			label="Close the voting now"
			sure="Tap again to stop waiting"
			onConfirm={() => send({ type: "closeVoting" })}
		/>
	) : null;
}

function Vote(props: PhaseProps) {
	const { view, round, send, isPicker } = props;
	const watching = isPicker || round.iMatched;
	return (
		<>
			<Word note={watching ? "Everyone's voting." : "Which one is real?"}>{round.word}</Word>
			<Matched round={round} />
			<ul class="slips">
				{round.ballot.map((e) => {
					const mine = e.id === round.myEntryId && !isPicker;
					return (
						<li key={e.id}>
							<button
								class="slip choice"
								disabled={watching}
								aria-pressed={round.myVote === e.id}
								onClick={() => send({ type: "vote", entryId: e.id })}
							>
								<span class="def">{e.text}</span>
								{mine && <small>Yours. A vote here is a bluff and won't score.</small>}
								{round.myVote === e.id && <small>Your vote</small>}
							</button>
						</li>
					);
				})}
			</ul>
			{(watching || round.myVote) && <Waiting view={view} />}
			<CloseVoting {...props} />
		</>
	);
}

function votesFor(view: View, entry: Round["revealed"][number]) {
	const names = (ids: Array<string>) => listNames(ids.map((id) => nameIn(view, id)));
	if (entry.kind === "real") {
		return entry.voters.length ? `Guessed by ${names(entry.voters)}` : "Nobody guessed it";
	}
	const fooled = fooledBy(entry);
	const bluffed = entry.voters.length > fooled.length;
	const parts = [
		fooled.length > 0 && `Fooled ${names(fooled)}`,
		bluffed && `${nameIn(view, entry.authorId)} voted for it as a bluff`,
	].filter(Boolean);
	return parts.length ? parts.join(". ") : "No votes";
}

function Reveal({ view, round, send, reads }: PhaseProps) {
	const done = round.revealCount === round.revealTotal;
	const newest = round.revealed.at(-1);
	return (
		<>
			<Word note={done ? undefined : "The votes are in."}>{round.word}</Word>
			{reads ? (
				<button
					class="primary"
					onClick={() => send({ type: "revealNext", from: round.revealCount })}
				>
					{done
						? "On to the funniest"
						: round.revealCount === round.revealTotal - 1
							? "Reveal the real one"
							: "Reveal the next one"}
				</button>
			) : (
				<p class="waiting">{round.pickerName} is revealing them one by one.</p>
			)}
			<ul class="slips newest-first">
				{round.revealed.map((e) => (
					<li key={e.id}>
						<div class={`slip ${e.kind} ${e === newest ? "featured" : ""}`}>
							<p class="def">{e.text}</p>
							{e.kind === "real" ? (
								<p class="stamp">The real definition</p>
							) : (
								<p class="author">Written by {nameIn(view, e.authorId)}</p>
							)}
							<p>{votesFor(view, e)}</p>
						</div>
					</li>
				))}
				{round.matched.map((e) => (
					<li key={e.id}>
						<div class="slip matched">
							<p class="def">{e.text}</p>
							<p class="author">{nameIn(view, e.authorId)} got it right by accident</p>
						</div>
					</li>
				))}
			</ul>
		</>
	);
}

function Funniest(props: PhaseProps) {
	const { view, round, send } = props;
	const fakes = round.revealed.filter((e) => e.kind === "fake");
	return (
		<>
			<Word note="Which one was the funniest? The winner gets a point.">{round.word}</Word>
			<ul class="slips">
				{fakes.map((e) => (
					<li key={e.id}>
						<button
							class="slip choice"
							aria-pressed={round.myFunny === e.id}
							onClick={() => send({ type: "voteFunniest", entryId: e.id })}
						>
							<span class="def">{e.text}</span>
							<small>{e.authorId === view.me ? "Yours" : nameIn(view, e.authorId)}</small>
						</button>
					</li>
				))}
			</ul>
			<button
				class="link"
				aria-pressed={round.funnyVoted && round.myFunny === null}
				onClick={() => send({ type: "voteFunniest", entryId: null })}
			>
				{round.funnyVoted && round.myFunny === null ? "You passed" : "None of them"}
			</button>
			{round.funnyVoted && <Waiting view={view} />}
			<CloseVoting {...props} />
		</>
	);
}

const REASONS = {
	guessed: "guessed the real one",
	fooled: "fooled people",
	matched: "wrote the real meaning",
	funniest: "was funniest",
};

function RoundSummary(props: {
	view: View;
	record: RoundRecord;
	starred: (id: string) => boolean;
	onStar: (id: string) => void;
}) {
	const { view, record } = props;
	const earners = view.players
		.map((p) => ({ ...p, points: record.points.filter((x) => x.playerId === p.id) }))
		.filter((p) => p.points.length);
	return (
		<>
			<Word note={record.entries.find((e) => e.kind === "real")?.text}>{record.word}</Word>
			{earners.length ? (
				<ul class="points">
					{earners.map((p) => (
						<li key={p.id}>
							<b>+{p.points.reduce((sum, x) => sum + x.n, 0)}</b>
							<span>
								{p.name} <small>{p.points.map((x) => REASONS[x.reason]).join(", ")}</small>
							</span>
						</li>
					))}
				</ul>
			) : (
				<p>No points this time.</p>
			)}
			<h2>Star the ones worth keeping</h2>
			<ul class="slips">
				{record.entries
					.filter((e) => e.kind !== "real")
					.map((e) => (
						<li key={e.id}>
							<div class="slip starry">
								<span>
									<span class="def">{e.text}</span>
									<small>
										{nameIn(view, e.authorId)}
										{e.funniest && " · voted funniest"}
									</small>
								</span>
								<Star on={props.starred(e.id)} onClick={() => props.onStar(e.id)} />
							</div>
						</li>
					))}
			</ul>
		</>
	);
}

function Between({ view, send }: { view: View; send: Send }) {
	const record = view.rounds.at(-1);
	const { error, starred, toggleStar } = useArchivedGame(view.id, view.me, view.rounds.length);
	const isHost = view.hostId === view.me;
	const canAdvance = isHost || record?.pickerId === view.me;
	const next = view.nextPickerId && nameIn(view, view.nextPickerId);
	return (
		<>
			{view.notice && <h1>{view.notice}</h1>}
			{record && !view.notice && (
				<RoundSummary view={view} record={record} starred={starred} onStar={toggleStar} />
			)}
			{record && error && <p class="error">{error}</p>}
			{canAdvance ? (
				<>
					<button
						class="primary"
						onClick={() => send({ type: "nextRound", after: view.rounds.length })}
					>
						{next
							? `Next round: ${view.nextPickerId === view.me ? "you pick" : `${next} picks`}`
							: "See the final scores"}
					</button>
					{isHost && !next && view.laps < MAX_LAPS && (
						<button onClick={() => send({ type: "addLap" })}>Give everyone another turn</button>
					)}
				</>
			) : (
				<p class="waiting">
					{next
						? `${view.nextPickerId === view.me ? "You pick" : `${next} picks`} next.`
						: "That was the last round."}
				</p>
			)}
		</>
	);
}

function Over({ view, send }: { view: View; send: Send }) {
	const { game, error, starred, toggleStar } = useArchivedGame(
		view.id,
		view.me,
		view.rounds.length,
	);
	const best = Math.max(...view.players.map((p) => p.score));
	const winners = view.players.filter((p) => p.score === best).map((p) => p.name);
	return (
		<>
			<h1>
				{best > 0
					? `${listNames(winners)} ${winners.length > 1 ? "win" : "wins"} with ${plural(best, "point")}`
					: "Game over"}
			</h1>
			<div class="row">
				<button class="primary" onClick={() => go("/")}>
					Back to the start
				</button>
				{view.hostId === view.me && view.laps < MAX_LAPS && (
					<button onClick={() => send({ type: "addLap" })}>Give everyone another turn</button>
				)}
			</div>
			{view.rounds.length > 0 && (
				<>
					<h2>Save some for posterity</h2>
					<p>The whole game is already in the family archive.</p>
					{error && <p class="error">{error}</p>}
					{game && (
						<Keepsakes
							title={`Dictionary, ${longDate(game.startedAt)}`}
							items={keepsakesOf(game)}
							starred={starred}
							onStar={toggleStar}
						/>
					)}
				</>
			)}
		</>
	);
}

function Players({ view, send }: { view: View; send: Send }) {
	const isHost = view.hostId === view.me;
	const over = view.phase === "over";
	const hostHere = view.players.find((p) => p.id === view.hostId)?.connected;
	const ranked = [...view.players].sort((a, b) => b.score - a.score);
	return (
		<aside>
			<h2>Scores</h2>
			<ol class="scores">
				{ranked.map((p) => (
					<li key={p.id} class={p.active && p.connected ? "" : "away"}>
						<span>
							{p.name}
							{p.id === view.round?.pickerId && <small> picking</small>}
							{!p.active ? <small> sitting out</small> : !p.connected && <small> away</small>}
						</span>
						{isHost && !over && p.active && p.id !== view.me && (
							<Confirm
								label="Skip"
								sure="Tap to skip"
								onConfirm={() => send({ type: "removePlayer", playerId: p.id })}
							/>
						)}
						<b>{p.score}</b>
					</li>
				))}
			</ol>
			{!over && (
				<div class="row">
					{isHost && (
						<Confirm
							label="End the game"
							sure="Tap again to end for everyone"
							onConfirm={() => send({ type: "endGame" })}
						/>
					)}
					{!isHost && !hostHere && (
						<button class="link" onClick={() => send({ type: "claimHost" })}>
							Take over as host
						</button>
					)}
					<Confirm
						label="Leave"
						sure="Tap again to leave"
						onConfirm={() => send({ type: "removePlayer", playerId: view.me })}
					/>
				</div>
			)}
		</aside>
	);
}
