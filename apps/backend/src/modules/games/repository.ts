import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  type Game, type GameCapability, type GameIntegrationCatalog, type GameSession, type SessionPlayer,
  GameCapabilitySchema, GameSchema, GameSessionSchema, GameSessionStateSchema, GameUpdateSchema,
  SessionPlayerSchema, type ActionType,
} from '@liveplay/shared-protocol';

type Row = {
  id?: unknown; name?: unknown; description?: unknown; version?: unknown; protocol_version?: unknown;
  enabled?: unknown; configuration?: unknown; created_at?: unknown; updated_at?: unknown; action_type?: unknown;
  parameter_schema?: unknown; game_id?: unknown; stream_id?: unknown; metadata?: unknown; state?: unknown;
  started_at?: unknown; stopped_at?: unknown; recovered_at?: unknown; session_id?: unknown; player_id?: unknown;
  joined_at?: unknown; left_at?: unknown; [key: string]: unknown;
};
export class GameConflictError extends Error {}
export class GameStateError extends Error {}

const now = () => new Date().toISOString();
const json = (value: unknown) => JSON.stringify(value);

export class GameRepository implements GameIntegrationCatalog {
  constructor(private readonly db: DatabaseSync) {}
  private game(row: Row): Game {
    const base = GameSchema.parse({ id: row.id, name: row.name, description: row.description, version: row.version,
      protocolVersion: row.protocol_version, enabled: Boolean(row.enabled), configuration: JSON.parse(String(row.configuration)) });
    return { ...base, createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
  }
  private capability(row: Row): GameCapability {
    return { ...GameCapabilitySchema.parse({ actionType: row.action_type, parameters: JSON.parse(String(row.parameter_schema)) }),
      gameId: String(row.game_id), createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
  }
  private session(row: Row): GameSession {
    const base = GameSessionSchema.parse({ id: row.id, gameId: row.game_id, streamId: row.stream_id,
      configuration: JSON.parse(String(row.configuration)), metadata: JSON.parse(String(row.metadata)) });
    return { ...base, id: String(row.id),
      state: GameSessionStateSchema.parse(row.state), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
      startedAt: row.started_at ? String(row.started_at) : null, stoppedAt: row.stopped_at ? String(row.stopped_at) : null,
      recoveredAt: row.recovered_at ? String(row.recovered_at) : null };
  }
  private player(row: Row): SessionPlayer {
    const base = SessionPlayerSchema.parse({ playerId: row.player_id, state: row.state, metadata: JSON.parse(String(row.metadata)) });
    return { ...base,
      sessionId: String(row.session_id), joinedAt: String(row.joined_at), leftAt: row.left_at ? String(row.left_at) : null,
      updatedAt: String(row.updated_at) };
  }
  createGame(input: unknown): Game {
    const game = GameSchema.parse(input); const stamp = now();
    try { this.db.prepare('INSERT INTO games(id,name,description,version,protocol_version,enabled,configuration,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(
      game.id, game.name, game.description, game.version, game.protocolVersion, Number(game.enabled), json(game.configuration), stamp, stamp,
    ); } catch { throw new GameConflictError('A game with that id or name already exists'); }
    return this.getGame(game.id)!;
  }
  getGame(id: string): Game | undefined { const row = this.db.prepare('SELECT * FROM games WHERE id=?').get(id); return row ? this.game(row) : undefined; }
  listGames(limit: number, before?: string): { items: Game[]; nextBefore: string | null } {
    const rows = before ? this.db.prepare('SELECT * FROM games WHERE created_at<? ORDER BY created_at DESC LIMIT ?').all(before, limit + 1) : this.db.prepare('SELECT * FROM games ORDER BY created_at DESC LIMIT ?').all(limit + 1);
    const items = rows.slice(0, limit).map((row) => this.game(row)); return { items, nextBefore: rows.length > limit ? items.at(-1)?.createdAt ?? null : null };
  }
  updateGame(id: string, input: unknown): Game | undefined {
    const current = this.getGame(id); if (!current) return undefined; const patch = GameUpdateSchema.parse(input);
    const next = {
      name: patch.name ?? current.name, description: patch.description ?? current.description,
      version: patch.version ?? current.version, enabled: patch.enabled ?? current.enabled,
      configuration: patch.configuration ?? current.configuration, updatedAt: now(),
    };
    try { this.db.prepare('UPDATE games SET name=?,description=?,version=?,enabled=?,configuration=?,updated_at=? WHERE id=?').run(next.name, next.description, next.version, Number(next.enabled), json(next.configuration), next.updatedAt, id); }
    catch { throw new GameConflictError('A game with that name already exists'); }
    return this.getGame(id);
  }
  listCapabilities(gameId: string): GameCapability[] { return this.db.prepare('SELECT * FROM game_capabilities WHERE game_id=? ORDER BY action_type').all(gameId).map((row) => this.capability(row)); }
  getCapability(gameId: string, actionType: ActionType): GameCapability | undefined {
    const row = this.db.prepare('SELECT * FROM game_capabilities WHERE game_id=? AND action_type=?').get(gameId, actionType);
    return row ? this.capability(row) : undefined;
  }
  putCapability(gameId: string, input: unknown): GameCapability | undefined {
    if (!this.getGame(gameId)) return undefined; const capability = GameCapabilitySchema.parse(input); const stamp = now();
    this.db.prepare('INSERT INTO game_capabilities(game_id,action_type,parameter_schema,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(game_id,action_type) DO UPDATE SET parameter_schema=excluded.parameter_schema,updated_at=excluded.updated_at').run(gameId, capability.actionType, json(capability.parameters), stamp, stamp);
    return this.capability(this.db.prepare('SELECT * FROM game_capabilities WHERE game_id=? AND action_type=?').get(gameId, capability.actionType)!);
  }
  removeCapability(gameId: string, actionType: string): boolean { return this.db.prepare('DELETE FROM game_capabilities WHERE game_id=? AND action_type=?').run(gameId, actionType).changes > 0; }
  createSession(input: unknown): GameSession {
    const session = GameSessionSchema.parse(input); const game = this.getGame(session.gameId);
    if (!game) throw new GameStateError('Game not found'); if (!game.enabled) throw new GameStateError('Game is disabled');
    const stamp = now(), id = session.id ?? crypto.randomUUID();
    this.db.prepare('INSERT INTO game_sessions(id,game_id,stream_id,configuration,metadata,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id, session.gameId, session.streamId, json(session.configuration), json(session.metadata), 'created', stamp, stamp);
    return this.getSession(id)!;
  }
  getSession(id: string): GameSession | undefined { const row = this.db.prepare('SELECT * FROM game_sessions WHERE id=?').get(id); return row ? this.session(row) : undefined; }
  listSessions(limit: number, filters: { before?: string; gameId?: string; state?: string } = {}): { items: GameSession[]; nextBefore: string | null } {
    const clauses: string[] = [], params: SQLInputValue[] = [];
    if (filters.before) { clauses.push('created_at<?'); params.push(filters.before); }
    if (filters.gameId) { clauses.push('game_id=?'); params.push(filters.gameId); }
    if (filters.state) { clauses.push('state=?'); params.push(filters.state); }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
    const rows = this.db.prepare(`SELECT * FROM game_sessions${where} ORDER BY created_at DESC LIMIT ?`).all(...params, limit + 1);
    const items = rows.slice(0, limit).map((row) => this.session(row)); return { items, nextBefore: rows.length > limit ? items.at(-1)?.createdAt ?? null : null };
  }
  transitionSession(id: string, transition: 'start' | 'stop' | 'recover', metadata?: Record<string, unknown>): GameSession | undefined {
    const current = this.getSession(id); if (!current) return undefined;
    const allowed = transition === 'start' ? ['created', 'recovering'] : transition === 'stop' ? ['created', 'active', 'recovering'] : ['active', 'stopped'];
    if (!allowed.includes(current.state)) throw new GameStateError(`Cannot ${transition} a ${current.state} session`);
    if (transition === 'start' && !this.getGame(current.gameId)?.enabled) throw new GameStateError('Game is disabled');
    const stamp = now(); const state = transition === 'start' ? 'active' : transition === 'stop' ? 'stopped' : 'recovering';
    const mergedMetadata = metadata ? { ...current.metadata, ...metadata } : current.metadata;
    try { this.db.prepare('UPDATE game_sessions SET state=?,metadata=?,updated_at=?,started_at=CASE WHEN ?=\'start\' THEN ? ELSE started_at END,stopped_at=CASE WHEN ?=\'stop\' THEN ? ELSE stopped_at END,recovered_at=CASE WHEN ?=\'recover\' THEN ? ELSE recovered_at END WHERE id=?').run(state, json(mergedMetadata), stamp, transition, stamp, transition, stamp, transition, stamp, id); }
    catch { throw new GameConflictError('Another active or recovering session already owns this game and stream'); }
    return this.getSession(id);
  }
  listPlayers(sessionId: string, limit: number, before?: string): { items: SessionPlayer[]; nextBefore: string | null } | undefined {
    if (!this.getSession(sessionId)) return undefined;
    const rows = before ? this.db.prepare('SELECT * FROM game_session_players WHERE session_id=? AND joined_at<? ORDER BY joined_at DESC LIMIT ?').all(sessionId, before, limit + 1) : this.db.prepare('SELECT * FROM game_session_players WHERE session_id=? ORDER BY joined_at DESC LIMIT ?').all(sessionId, limit + 1);
    const items = rows.slice(0, limit).map((row) => this.player(row)); return { items, nextBefore: rows.length > limit ? items.at(-1)?.joinedAt ?? null : null };
  }
  joinPlayer(sessionId: string, input: unknown): SessionPlayer | undefined {
    const session = this.getSession(sessionId); if (!session) return undefined;
    if (!['active', 'recovering'].includes(session.state)) throw new GameStateError('Players can only join an active or recovering session');
    const player = SessionPlayerSchema.parse(input); if (player.state !== 'joined') throw new GameStateError('Players must join in joined state');
    const current = this.db.prepare('SELECT * FROM game_session_players WHERE session_id=? AND player_id=?').get(sessionId, player.playerId) as Row | undefined; const stamp = now();
    if (current?.state === 'joined') throw new GameConflictError('Player is already joined to this session');
    if (current) this.db.prepare('UPDATE game_session_players SET state=\'joined\',metadata=?,joined_at=?,left_at=NULL,updated_at=? WHERE session_id=? AND player_id=?').run(json(player.metadata), stamp, stamp, sessionId, player.playerId);
    else this.db.prepare('INSERT INTO game_session_players(session_id,player_id,state,metadata,joined_at,updated_at) VALUES(?,?,?,?,?,?)').run(sessionId, player.playerId, 'joined', json(player.metadata), stamp, stamp);
    return this.player(this.db.prepare('SELECT * FROM game_session_players WHERE session_id=? AND player_id=?').get(sessionId, player.playerId)!);
  }
  leavePlayer(sessionId: string, playerId: string): SessionPlayer | undefined {
    const changed = this.db.prepare('UPDATE game_session_players SET state=\'left\',left_at=?,updated_at=? WHERE session_id=? AND player_id=? AND state=\'joined\'').run(now(), now(), sessionId, playerId).changes;
    if (!changed) return undefined; return this.player(this.db.prepare('SELECT * FROM game_session_players WHERE session_id=? AND player_id=?').get(sessionId, playerId)!);
  }
  getSessionForRouting(gameId: string, streamId: string, actionType: ActionType): GameSession | undefined {
    const row = this.db.prepare("SELECT s.* FROM game_sessions s JOIN games g ON g.id=s.game_id JOIN game_capabilities c ON c.game_id=g.id WHERE s.game_id=? AND s.stream_id=? AND s.state='active' AND g.enabled=1 AND c.action_type=?").get(gameId, streamId, actionType);
    return row ? this.session(row) : undefined;
  }
}
