import { useState } from "preact/hooks";
import { asText, download, keepsakeNotes } from "./lib.ts";
import type { Keepsake } from "./lib.ts";

interface Props {
	title: string;
	items: Array<Keepsake>;
	starred?: (id: string) => boolean;
	onStar?: (id: string) => void;
}

/** A list of definitions people can star, tick, and take away with them. */
export function Keepsakes({ title, items, starred, onStar }: Props) {
	const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
	const [done, setDone] = useState("");
	const chosen = items.filter((k) => picked.has(k.id));
	const text = () => asText(title, chosen);
	const choose = (keep: (k: Keepsake) => boolean) => {
		setPicked(new Set(items.filter(keep).map((k) => k.id)));
	};
	const toggle = (id: string) => {
		const next = new Set(picked);
		if (!next.delete(id)) {
			next.add(id);
		}
		setPicked(next);
	};
	const share = async () => {
		try {
			await navigator.share({ title, text: text() });
		} catch (error) {
			if (!(error instanceof DOMException && error.name === "AbortError")) {
				setDone("Sharing didn't work here. Try Copy instead.");
			}
		}
	};
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text());
			setDone("Copied. Paste it anywhere.");
		} catch {
			setDone("Copying isn't allowed here. Try Download instead.");
		}
	};

	if (!items.length) {
		return <p class="quiet">Nothing here yet.</p>;
	}
	return (
		<div class="keepsakes">
			<div class="choose">
				<span>Select</span>
				<button class="link" onClick={() => choose(() => true)}>
					All
				</button>
				<button class="link" onClick={() => choose((k) => k.stars > 0 || starred?.(k.id) === true)}>
					Starred
				</button>
				<button class="link" onClick={() => choose((k) => k.funniest)}>
					Funniest
				</button>
				<button class="link" onClick={() => choose(() => false)}>
					None
				</button>
			</div>
			<ul>
				{items.map((k, i) => {
					const previous = items[i - 1];
					const heading = previous?.word !== k.word || previous.real !== k.real;
					return (
						<li key={k.id}>
							{heading && (
								<div class="headword">
									<h3 class="word">{k.word}</h3>
									<p class="real-def">{k.real}</p>
								</div>
							)}
							<div class="keepsake">
								<label>
									<input type="checkbox" checked={picked.has(k.id)} onChange={() => toggle(k.id)} />
									<span>
										<span class="def">{k.text}</span>
										<small>{[k.author, ...keepsakeNotes(k)].join(" · ")}</small>
									</span>
								</label>
								{onStar ? (
									<Star on={starred?.(k.id) === true} onClick={() => onStar(k.id)} />
								) : (
									k.stars > 0 && <span class="star-count">★ {k.stars}</span>
								)}
							</div>
						</li>
					);
				})}
			</ul>
			{chosen.length > 0 && (
				<div class="export" role="region" aria-label="Save selected definitions">
					<strong>{chosen.length} selected</strong>
					<div class="row">
						{"share" in navigator && (
							<button class="primary" onClick={() => void share()}>
								Share
							</button>
						)}
						<button onClick={() => void copy()}>Copy</button>
						<a
							class="button"
							href={`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text())}`}
						>
							Email
						</a>
						<button onClick={() => download(title, text())}>Download</button>
					</div>
					<p role="status">{done}</p>
				</div>
			)}
		</div>
	);
}

export function Star({ on, onClick }: { on: boolean; onClick: () => void }) {
	return (
		<button
			class={`star ${on ? "on" : ""}`}
			aria-pressed={on}
			aria-label="Star this definition"
			onClick={onClick}
		>
			{on ? "★" : "☆"}
		</button>
	);
}
