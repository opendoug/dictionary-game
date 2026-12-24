import { useEffect, useRef, useState } from "preact/hooks";
import type { Action, View } from "../src/engine.ts";
import { api } from "./lib.ts";

export type Send = (action: Action | { type: "rejoin" }) => void;
type Status = "connecting" | "live" | "missing" | "removed";

/** Keeps a live connection to one game, reconnecting whenever a phone wakes up. */
export function useGame(code: string, playerId: string) {
	const [view, setView] = useState<View | null>(null);
	const [status, setStatus] = useState<Status>("connecting");
	const [error, setError] = useState("");
	const socket = useRef<WebSocket | null>(null);

	useEffect(() => {
		let stopped = false;
		let tries = 0;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let lastHeard = Date.now();

		const connect = () => {
			clearTimeout(retry);
			const scheme = location.protocol === "https:" ? "wss" : "ws";
			const ws = new WebSocket(
				`${scheme}://${location.host}/api/games/${code}/socket?player=${playerId}`,
			);
			socket.current = ws;
			lastHeard = Date.now();
			ws.onmessage = (event) => {
				lastHeard = Date.now();
				if (event.data === "pong") {
					return;
				}
				const message = JSON.parse(String(event.data)) as
					| { kind: "state"; view: View }
					| { kind: "error"; message: string };
				if (message.kind === "state") {
					tries = 0;
					setStatus("live");
					setView(message.view);
				} else {
					setError(message.message);
				}
			};
			ws.onclose = (event) => {
				if (stopped || socket.current !== ws) {
					return;
				}
				if (event.code === 4004 || event.code === 4001) {
					stopped = true;
					setStatus(event.code === 4004 ? "missing" : "removed");
					return;
				}
				setStatus("connecting");
				tries++;
				if (tries === 2) {
					// Finds out whether we've simply been signed out.
					api("/members").catch(() => {});
				}
				retry = setTimeout(connect, Math.min(8000, 400 * 2 ** tries) * (0.7 + Math.random() * 0.6));
			};
		};

		const reconnectNow = () => {
			const old = socket.current;
			socket.current = null;
			old?.close();
			setStatus("connecting");
			connect();
		};
		const onWake = () => {
			if (stopped || document.visibilityState !== "visible") {
				return;
			}
			const open = socket.current?.readyState === WebSocket.OPEN;
			if (!open || Date.now() - lastHeard > 40_000) {
				reconnectNow();
			}
		};
		const heartbeat = setInterval(() => {
			if (stopped || socket.current?.readyState !== WebSocket.OPEN) {
				return;
			}
			if (Date.now() - lastHeard > 60_000) {
				reconnectNow();
			} else {
				socket.current.send("ping");
			}
		}, 20_000);

		document.addEventListener("visibilitychange", onWake);
		addEventListener("online", onWake);
		connect();
		return () => {
			stopped = true;
			clearTimeout(retry);
			clearInterval(heartbeat);
			document.removeEventListener("visibilitychange", onWake);
			removeEventListener("online", onWake);
			socket.current?.close();
		};
	}, [code, playerId]);

	const send: Send = (action) => {
		setError("");
		if (socket.current?.readyState === WebSocket.OPEN) {
			socket.current.send(JSON.stringify(action));
		} else {
			setError("Reconnecting. Try that again in a moment.");
		}
	};
	return { view, status, error, send };
}
