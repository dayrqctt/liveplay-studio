import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const stamp = () => new Date().toISOString();

export type IssuedCredential = { id: string; credential: string; expiresAt: string; sessionId: string };
export type CredentialView = { id: string; sessionId: string; label: string; expiresAt: string; revokedAt: string | null; createdAt: string; lastUsedAt: string | null };

/** Credentials are random bearer secrets; only SHA-256 hashes are persisted. */
export class GameCredentialRepository {
  constructor(private readonly db: DatabaseSync) {}
  issue(sessionId: string, expiresInSeconds: number, label = ''): IssuedCredential {
    const id = crypto.randomUUID(); const credential = randomBytes(32).toString('base64url');
    const expiresAtMs = Date.now() + expiresInSeconds * 1000; const createdAt = stamp();
    this.db.prepare('INSERT INTO game_credentials(id,session_id,token_hash,label,expires_at,created_at) VALUES(?,?,?,?,?,?)').run(id, sessionId, hash(credential), label, expiresAtMs, createdAt);
    return { id, credential, sessionId, expiresAt: new Date(expiresAtMs).toISOString() };
  }
  list(sessionId: string): CredentialView[] {
    return this.db.prepare('SELECT id,session_id,label,expires_at,revoked_at,created_at,last_used_at FROM game_credentials WHERE session_id=? ORDER BY created_at DESC').all(sessionId).map((row) => this.view(row));
  }
  revoke(sessionId: string, id: string): boolean {
    return this.db.prepare('UPDATE game_credentials SET revoked_at=? WHERE id=? AND session_id=? AND revoked_at IS NULL').run(stamp(), id, sessionId).changes > 0;
  }
  verify(token: string, sessionId: string): { id: string } | undefined {
    const tokenHash = hash(token);
    const row = this.db.prepare('SELECT id,token_hash FROM game_credentials WHERE session_id=? AND token_hash=? AND revoked_at IS NULL AND expires_at>?').get(sessionId, tokenHash, Date.now()) as Row | undefined;
    // Keep comparison timing-safe even though the indexed lookup is the authorization selector.
    if (!row || typeof row['token_hash'] !== 'string') return undefined;
    const actual = Buffer.from(String(row['token_hash'])); const candidate = Buffer.from(tokenHash);
    if (actual.length !== candidate.length || !timingSafeEqual(actual, candidate)) return undefined;
    const id = String(row['id']); this.db.prepare('UPDATE game_credentials SET last_used_at=? WHERE id=?').run(stamp(), id);
    return { id };
  }
  private view(row: Row): CredentialView {
    return { id: String(row['id']), sessionId: String(row['session_id']), label: String(row['label']), expiresAt: new Date(Number(row['expires_at'])).toISOString(), revokedAt: row['revoked_at'] ? String(row['revoked_at']) : null, createdAt: String(row['created_at']), lastUsedAt: row['last_used_at'] ? String(row['last_used_at']) : null };
  }
}
