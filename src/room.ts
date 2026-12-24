import { DurableObject, exports } from "cloudflare:workers";
import type { GameRecord, Member } from "./archive.ts";
import { act, createGame, GameError, join, scores, viewFor } from "./engine.ts";
import type { Action, Game } from "./engine.ts";

const KEEP_ROOM_FOR = 30 * 24 * 60 * 60 * 1000;
const RETRY_ARCHIVE_AFTER = 60 * 1000;

/** Close codes the app acts on; anything else makes it reconnect. */
const NO_SUCH_GAME = 4004;
const REMOVED = 4001;

type ClientMessage = Action | { type: "rejoin" };

/** One live game. Holds every secret and sends each player only their own view. */
export class GameRoom extends DurableObject {
	private game: Game | null;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.game = ctx.storage.kv.get<Game>("game") ?? null;
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
	}

	/** Returns false if this room code is already taken. */
	async create(code: string, laps: number, host: Member): Promise<boolean> {
		if (this.game) {
			return false;
		}
		await this.commit(createGame({ code, laps, host, now: Date.now() }));
		return true;
	}

	override async fetch(request: Request): Promise<Response> {
		const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
		const who: Member = {
			id: request.headers.get("X-Player-Id")!,
			name: decodeURIComponent(request.headers.get("X-Player-Name")!),
		};
		this.ctx.acceptWebSocket(server, [who.id]);
		server.serializeAttachment(who);
		if (this.game) {
			const game = structuredClone(this.game);
			join(game, who);
			await this.commit(game);
		} else {
			server.close(NO_SUCH_GAME, "No such game");
		}
		return new Response(null, { status: 101, webSocket: client });
	}

	override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
		const who = ws.deserializeAttachment() as Member;
		if (!this.game) {
			ws.close(NO_SUCH_GAME, "No such game");
			return;
		}
		try {
			const message = JSON.parse(String(data)) as ClientMessage;
			let next: Game;
			if (message.type === "rejoin") {
				next = structuredClone(this.game);
				join(next, who);
			} else {
				next = act(this.game, who.id, message, { connected: this.connected() });
			}
			await this.commit(next);
		} catch (error) {
			const expected = error instanceof GameError;
			if (!expected) {
				console.error({ message: "Action failed", error: String(error) });
			}
			ws.send(
				JSON.stringify({
					kind: "error",
					message: expected ? error.message : "Something went wrong. Try that again.",
				}),
			);
			this.sendView(ws);
		}
	}

	override webSocketClose(ws: WebSocket): void {
		ws.close();
		this.broadcast(ws);
	}

	override webSocketError(ws: WebSocket): void {
		this.broadcast(ws);
	}

	override async alarm(): Promise<void> {
		if (this.ctx.storage.kv.get<boolean>("unsaved")) {
			await this.archive();
			return;
		}
		// Finished rounds are already in the archive, so an old room can go.
		for (const ws of this.ctx.getWebSockets()) {
			ws.close(NO_SUCH_GAME, "No such game");
		}
		this.game = null;
		await this.ctx.storage.deleteAll();
	}

	private async commit(next: Game) {
		const changed =
			next.rounds.length > 0 &&
			(next.rounds.length !== this.game?.rounds.length || next.phase !== this.game.phase);
		this.ctx.storage.kv.put("game", next);
		if (changed) {
			this.ctx.storage.kv.put("unsaved", true);
		}
		this.game = next;
		// Archive first, so definitions can be starred as soon as players see them.
		if (changed) {
			await this.archive();
		} else {
			await this.ctx.storage.setAlarm(Date.now() + KEEP_ROOM_FOR);
		}
		this.broadcast();
	}

	private async archive() {
		const game = this.game;
		if (!game) {
			return;
		}
		const totals = scores(game);
		const record: GameRecord = {
			id: game.id,
			code: game.code,
			startedAt: game.startedAt,
			finished: game.phase === "over",
			players: game.players
				.map((p) => ({ id: p.id, name: p.name, score: totals[p.id] ?? 0 }))
				.sort((a, b) => b.score - a.score),
			rounds: game.rounds,
		};
		try {
			await exports.Family.getByName("family").saveGame(record);
			// If the game moved on while saving, that change does its own save.
			if (this.game === game) {
				this.ctx.storage.kv.delete("unsaved");
			}
			await this.ctx.storage.setAlarm(Date.now() + KEEP_ROOM_FOR);
		} catch (error) {
			console.error({ message: "Archive save failed; will retry", error: String(error) });
			await this.ctx.storage.setAlarm(Date.now() + RETRY_ARCHIVE_AFTER);
		}
	}

	private connected(except?: WebSocket): Set<string> {
		const ids = new Set<string>();
		for (const ws of this.ctx.getWebSockets()) {
			if (ws !== except && ws.readyState === WebSocket.OPEN) {
				ids.add((ws.deserializeAttachment() as Member).id);
			}
		}
		return ids;
	}

	private sendView(ws: WebSocket, connected = this.connected()) {
		if (!this.game || ws.readyState !== WebSocket.OPEN) {
			return;
		}
		const { id } = ws.deserializeAttachment() as Member;
		if (!this.game.players.some((p) => p.id === id)) {
			ws.close(REMOVED, "Removed from the game");
			return;
		}
		ws.send(JSON.stringify({ kind: "state", view: viewFor(this.game, id, connected) }));
	}

	private broadcast(except?: WebSocket) {
		const connected = this.connected(except);
		for (const ws of this.ctx.getWebSockets()) {
			if (ws !== except) {
				this.sendView(ws, connected);
			}
		}
	}
}
