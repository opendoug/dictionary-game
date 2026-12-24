import { DurableObject } from "cloudflare:workers";
import type { ArchivedGame, FoundEntry, GameRecord, GameSummary, Member } from "./archive.ts";
import { fooledBy } from "./engine.ts";

const LOGIN_TRIES = 10;
const LOGIN_WINDOW = 15 * 60 * 1000;

type EntryRow = Omit<FoundEntry, "funniest" | "kind"> & {
	funniest: number;
	kind: string;
};

/** The family's player list and permanent archive. There is exactly one of these. */
export class Family extends DurableObject {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.storage.sql.exec(`
			CREATE TABLE IF NOT EXISTS members (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL UNIQUE COLLATE NOCASE
			);
			CREATE TABLE IF NOT EXISTS games (
				id TEXT PRIMARY KEY,
				started_at INTEGER NOT NULL,
				record TEXT NOT NULL
			);
			CREATE TABLE IF NOT EXISTS entries (
				id TEXT PRIMARY KEY,
				game_id TEXT NOT NULL,
				n INTEGER NOT NULL,
				word TEXT NOT NULL,
				real TEXT NOT NULL,
				text TEXT NOT NULL,
				kind TEXT NOT NULL,
				author_id TEXT NOT NULL,
				votes INTEGER NOT NULL,
				laughs INTEGER NOT NULL,
				funniest INTEGER NOT NULL
			);
			CREATE INDEX IF NOT EXISTS entries_game ON entries (game_id);
			CREATE TABLE IF NOT EXISTS stars (
				entry_id TEXT NOT NULL,
				game_id TEXT NOT NULL,
				member_id TEXT NOT NULL,
				PRIMARY KEY (entry_id, member_id)
			);
			CREATE TABLE IF NOT EXISTS login_failures (ip TEXT NOT NULL, at INTEGER NOT NULL);
		`);
	}

	private get sql() {
		return this.ctx.storage.sql;
	}

	// Passcode guessing

	loginAllowed(ip: string): boolean {
		this.sql.exec("DELETE FROM login_failures WHERE at < ?", Date.now() - LOGIN_WINDOW);
		const { n } = this.sql
			.exec<{ n: number }>("SELECT COUNT(*) AS n FROM login_failures WHERE ip = ?", ip)
			.one();
		return n < LOGIN_TRIES;
	}

	loginFailed(ip: string): void {
		this.sql.exec("INSERT INTO login_failures VALUES (?, ?)", ip, Date.now());
	}

	// Players

	members(): Array<Member> {
		return this.sql
			.exec<{ id: string; name: string }>("SELECT id, name FROM members ORDER BY name")
			.toArray();
	}

	member(id: string): Member | null {
		return (
			this.sql
				.exec<{ id: string; name: string }>("SELECT id, name FROM members WHERE id = ?", id)
				.toArray()[0] ?? null
		);
	}

	/** Returns the existing player if the name is already on the list. */
	addMember(name: string): Member {
		this.sql.exec(
			"INSERT INTO members VALUES (?, ?) ON CONFLICT (name) DO NOTHING",
			crypto.randomUUID(),
			name,
		);
		return this.sql
			.exec<{ id: string; name: string }>("SELECT id, name FROM members WHERE name = ?", name)
			.one();
	}

	// Games

	saveGame(record: GameRecord): void {
		this.ctx.storage.transactionSync(() => {
			this.sql.exec(
				`INSERT INTO games VALUES (?, ?, ?)
				 ON CONFLICT (id) DO UPDATE SET record = excluded.record`,
				record.id,
				record.startedAt,
				JSON.stringify(record),
			);
			this.sql.exec("DELETE FROM entries WHERE game_id = ?", record.id);
			for (const round of record.rounds) {
				const real = round.entries.find((e) => e.kind === "real")?.text ?? "";
				for (const e of round.entries) {
					this.sql.exec(
						"INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
						e.id,
						record.id,
						round.n,
						round.word,
						real,
						e.text,
						e.kind,
						e.authorId,
						fooledBy(e).length,
						e.funnyVoters.length,
						e.funniest ? 1 : 0,
					);
				}
			}
		});
	}

	games(): Array<GameSummary> {
		return this.sql
			.exec<{ record: string }>("SELECT record FROM games ORDER BY started_at DESC LIMIT 500")
			.toArray()
			.map((row) => {
				const g = JSON.parse(row.record) as GameRecord;
				return {
					id: g.id,
					startedAt: g.startedAt,
					finished: g.finished,
					players: g.players,
					words: g.rounds.map((r) => r.word),
				};
			});
	}

	game(id: string): ArchivedGame | null {
		const row = this.sql
			.exec<{ record: string }>("SELECT record FROM games WHERE id = ?", id)
			.toArray()[0];
		if (!row) {
			return null;
		}
		return { ...(JSON.parse(row.record) as GameRecord), stars: this.stars(id) };
	}

	private stars(gameId: string) {
		const stars: Record<string, Array<string>> = {};
		for (const s of this.sql.exec<{ entry_id: string; member_id: string }>(
			"SELECT entry_id, member_id FROM stars WHERE game_id = ?",
			gameId,
		)) {
			(stars[s.entry_id] ??= []).push(s.member_id);
		}
		return stars;
	}

	setStar(entryId: string, memberId: string, on: boolean): boolean {
		const entry = this.sql
			.exec<{ game_id: string }>("SELECT game_id FROM entries WHERE id = ?", entryId)
			.toArray()[0];
		if (!entry || !this.member(memberId)) {
			return false;
		}
		if (on) {
			this.sql.exec(
				"INSERT OR IGNORE INTO stars VALUES (?, ?, ?)",
				entryId,
				entry.game_id,
				memberId,
			);
		} else {
			this.sql.exec("DELETE FROM stars WHERE entry_id = ? AND member_id = ?", entryId, memberId);
		}
		return true;
	}

	// Looking things up

	private find(where: string, order: string, ...values: Array<string>): Array<FoundEntry> {
		return this.sql
			.exec<EntryRow>(
				`SELECT e.id, e.game_id AS gameId, g.started_at AS startedAt, e.word, e.real,
					e.text, e.kind, COALESCE(m.name, 'Someone') AS author, e.votes, e.laughs,
					e.funniest,
					(SELECT COUNT(*) FROM stars s WHERE s.entry_id = e.id) AS stars
				 FROM entries e
				 JOIN games g ON g.id = e.game_id
				 LEFT JOIN members m ON m.id = e.author_id
				 WHERE ${where} ORDER BY ${order} LIMIT 200`,
				...values,
			)
			.toArray()
			.map((row) => ({
				...row,
				kind: row.kind as FoundEntry["kind"],
				funniest: row.funniest === 1,
			}));
	}

	search(text: string, memberId: string): Array<FoundEntry> {
		const where = ["e.kind != 'real'"];
		const values: Array<string> = [];
		if (text) {
			const like = `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;
			where.push(
				String.raw`(e.word LIKE ? ESCAPE '\' OR e.text LIKE ? ESCAPE '\' OR e.real LIKE ? ESCAPE '\')`,
			);
			values.push(like, like, like);
		}
		if (memberId) {
			where.push("e.author_id = ?");
			values.push(memberId);
		}
		return this.find(where.join(" AND "), "g.started_at DESC, e.n, e.id", ...values);
	}

	hallOfFame(): Array<FoundEntry> {
		return this.find(
			"e.kind != 'real' AND (e.funniest = 1 OR stars > 0)",
			"stars DESC, e.laughs DESC, g.started_at DESC, e.id",
		);
	}
}
