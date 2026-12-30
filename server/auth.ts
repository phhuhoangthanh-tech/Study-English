import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_USER_ID } from './db.js';

const SESSION_COOKIE = 'echostep_session';

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

export function createSession(db: DatabaseSync, userId: string, ttlDays = 30): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlDays * 86_400_000);
  db.prepare(
    'INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, now.toISOString(), expires.toISOString());
  return rawToken;
}

export function setSessionCookie(res: ServerResponse, rawToken: string, isSecure = false): void {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${30 * 86400}`,
  ];
  if (isSecure) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

/**
 * Resolve authenticated userId strictly on the server from session cookie or Bearer token.
 * NEVER trusts a userId sent in request body or query params.
 */
export function resolveAuthenticatedUser(
  db: DatabaseSync,
  req: IncomingMessage,
  options: { autoProvisionDefault?: boolean } = {}
): { userId: string; newSessionToken?: string } | null {
  const authHeader = req.headers.authorization;
  const hasExplicitBearer = Boolean(authHeader && authHeader.toLowerCase().startsWith('bearer '));
  let rawToken: string | null = hasExplicitBearer ? authHeader!.slice(7).trim() : null;
  if (!rawToken) {
    const cookies = parseCookies(req);
    rawToken = cookies[SESSION_COOKIE] ?? null;
  }

  if (rawToken) {
    const row = db
      .prepare('SELECT user_id, expires_at FROM user_sessions WHERE token_hash = ?')
      .get(hashToken(rawToken)) as { user_id: string; expires_at: string } | undefined;
    if (row && Date.parse(row.expires_at) > Date.now()) {
      return { userId: row.user_id };
    }
    // Strict Bearer tokens never fall back to auto-provision; stale browser cookies in single-user mode rotate cleanly
    if (hasExplicitBearer || !options.autoProvisionDefault) {
      return null;
    }
  }

  if (options.autoProvisionDefault) {
    const token = createSession(db, DEFAULT_USER_ID);
    return { userId: DEFAULT_USER_ID, newSessionToken: token };
  }

  return null;
}

/** Constant-time verification of the internal reminder scheduler token. */
export function verifyInternalToken(req: IncomingMessage, expectedToken: string | undefined): boolean {
  if (!expectedToken || expectedToken.length < 8) return false;
  const authHeader = req.headers.authorization;
  const xToken = req.headers['x-internal-token'];
  let candidate = '';
  if (typeof xToken === 'string') {
    candidate = xToken.trim();
  } else if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    candidate = authHeader.slice(7).trim();
  }
  if (!candidate) return false;

  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
