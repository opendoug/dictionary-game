import { render } from "preact";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Member } from "../src/archive.ts";
import { Archive, GameRecordPage } from "./archive.tsx";
import { GamePage } from "./game.tsx";
import { api, go, identity, messageOf, plural, session } from "./lib.ts";
import "./styles.css";

function App() {
	const [path, setPath] = useState(location.pathname);
	const [members, setMembers] = useState<Array<Member> | null>(null);
	const [signedOut, setSignedOut] = useState(false);
	const [error, setError] = useState("");
	const [me, setMe] = useState<Member | null>(identity.current());

	const load = () => {
		setError("");
		api<Array<Member>>("/members").then(
			(list) => {
				setMembers(list);
				setSignedOut(false);
			},
			(error_: unknown) => setError(messageOf(error_)),
		);
	};
	useEffect(() => {
		session.onSignedOut = () => setSignedOut(true);
		const onNavigate = () => setPath(location.pathname);
		addEventListener("popstate", onNavigate);
		load();
		return () => removeEventListener("popstate", onNavigate);
	}, []);

	if (signedOut) {
		return (
			<Shell>
				<Passcode onDone={load} />
			</Shell>
		);
	}
	if (!members) {
		return (
			<Shell>
				{error && (
					<main>
						<p class="error">{error}</p>
						<button onClick={load}>Try again</button>
					</main>
				)}
			</Shell>
		);
	}
	if (!me || !members.some((m) => m.id === me.id)) {
		return (
			<Shell>
				<WhoAreYou
					members={members}
					onDone={(member) => {
						identity.set(member);
						setMe(member);
						load();
					}}
				/>
			</Shell>
		);
	}

	const switchPlayer = () => {
		identity.clear();
		setMe(null);
	};
	const game = /^\/g\/([a-z]{4})$/i.exec(path);
	if (game) {
		const code = game[1].toUpperCase();
		return <GamePage key={`${code}${me.id}`} code={code} me={me} onSwitchPlayer={switchPlayer} />;
	}
	const record = /^\/archive\/([\w-]+)$/.exec(path);
	return (
		<Shell me={me} onSwitchPlayer={switchPlayer}>
			{record ? (
				<GameRecordPage id={record[1]} me={me} />
			) : path === "/archive" ? (
				<Archive />
			) : (
				<Home me={me} />
			)}
		</Shell>
	);
}

function Shell(props: { me?: Member; onSwitchPlayer?: () => void; children?: ComponentChildren }) {
	return (
		<>
			<header class="cover">
				<button class="title" onClick={() => go("/")}>
					Dictionary
				</button>
				{props.me && (
					<button class="tab" onClick={props.onSwitchPlayer}>
						{props.me.name}
						<small>Switch</small>
					</button>
				)}
			</header>
			{props.children}
		</>
	);
}

function Passcode({ onDone }: { onDone: () => void }) {
	const [passcode, setPasscode] = useState("");
	const [error, setError] = useState("");
	const submit = async (event: Event) => {
		event.preventDefault();
		try {
			await api("/login", { passcode });
			onDone();
		} catch (error_) {
			setError(messageOf(error_));
		}
	};
	return (
		<main>
			<h1>Family only</h1>
			<form onSubmit={(e) => void submit(e)}>
				<label>
					Family passcode
					<input
						type="password"
						autocomplete="current-password"
						value={passcode}
						onInput={(e) => setPasscode(e.currentTarget.value)}
					/>
				</label>
				{error && <p class="error">{error}</p>}
				<button class="primary" disabled={!passcode.trim()}>
					Come in
				</button>
			</form>
		</main>
	);
}

function WhoAreYou(props: { members: Array<Member>; onDone: (m: Member) => void }) {
	const [name, setName] = useState("");
	const [error, setError] = useState("");
	const suggested = props.members.find((m) => m.id === identity.suggested()?.id);
	const others = props.members.filter((m) => m !== suggested);
	const add = async (event: Event) => {
		event.preventDefault();
		try {
			props.onDone(await api<Member>("/members", { name }));
		} catch (error_) {
			setError(messageOf(error_));
		}
	};
	return (
		<main>
			<h1>Who's playing?</h1>
			{suggested && (
				<button class="primary" onClick={() => props.onDone(suggested)}>
					I'm {suggested.name}
				</button>
			)}
			{others.length > 0 && (
				<div class="names">
					{others.map((m) => (
						<button key={m.id} onClick={() => props.onDone(m)}>
							{m.name}
						</button>
					))}
				</div>
			)}
			<form onSubmit={(e) => void add(e)}>
				<label>
					{props.members.length ? "Not on the list? Add your name" : "Your name or nickname"}
					<input
						maxLength={24}
						autocomplete="off"
						value={name}
						onInput={(e) => setName(e.currentTarget.value)}
					/>
				</label>
				{error && <p class="error">{error}</p>}
				<button disabled={!name.trim()}>Add me</button>
			</form>
		</main>
	);
}

function Home({ me }: { me: Member }) {
	const [laps, setLaps] = useState(1);
	const [code, setCode] = useState("");
	const [error, setError] = useState("");
	const start = async () => {
		try {
			const game = await api<{ code: string }>("/games", { playerId: me.id, laps });
			go(`/g/${game.code}`);
		} catch (error_) {
			setError(messageOf(error_));
		}
	};
	return (
		<main class="home">
			<section>
				<h1>Start a game</h1>
				<div class="stepper">
					<button aria-label="Fewer turns" disabled={laps <= 1} onClick={() => setLaps(laps - 1)}>
						−
					</button>
					<span>Everyone picks {plural(laps, "word")}</span>
					<button aria-label="More turns" disabled={laps >= 10} onClick={() => setLaps(laps + 1)}>
						+
					</button>
				</div>
				<button class="primary" onClick={() => void start()}>
					Start a game
				</button>
				{error && <p class="error">{error}</p>}
			</section>
			<section>
				<h2>Join a game</h2>
				<form
					class="join"
					onSubmit={(e) => {
						e.preventDefault();
						go(`/g/${code}`);
					}}
				>
					<label>
						Four-letter code
						<input
							class="code-input"
							maxLength={4}
							autocomplete="off"
							autocapitalize="characters"
							spellcheck={false}
							value={code}
							onInput={(e) =>
								setCode(e.currentTarget.value.replaceAll(/[^a-z]/gi, "").toUpperCase())
							}
						/>
					</label>
					<button disabled={code.length !== 4}>Join</button>
				</form>
			</section>
			<section>
				<h2>Look back</h2>
				<button onClick={() => go("/archive")}>Open the family archive</button>
			</section>
		</main>
	);
}

render(<App />, document.getElementById("app")!);
