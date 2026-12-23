import { FastifyReply, FastifyRequest } from 'fastify';
import { db, nowIso } from './db.js';
import { randomId, randomToken, sha256 } from './crypto.js';

export type TeamRole = 'owner' | 'admin' | 'qa_lead' | 'member' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface TeamMembership {
  team_id: string;
  user_id: string;
  role: TeamRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
    sessionTokenHash?: string;
  }
}

export const SESSION_COOKIE = 'iqhub_session';
const SESSION_DAYS = 14;

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = randomToken(32);
  const tokenHash = sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, expiresAt, nowIso());
  return { token, expiresAt };
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.IQHUB_COOKIE_SECURE === 'true',
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

export function getAuthFromRequest(req: FastifyRequest): AuthUser | null {
  let token = req.cookies?.[SESSION_COOKIE];
  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    }
  }
  if (!token) return null;
  const tokenHash = sha256(token);
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as { id: string; email: string; name: string; expires_at: string } | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  req.authUser = { id: row.id, email: row.email, name: row.name };
  req.sessionTokenHash = tokenHash;
  return req.authUser;
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const user = getAuthFromRequest(req);
  if (!user) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }
}

export function getMembership(teamId: string, userId: string): TeamMembership | null {
  const row = db
    .prepare('SELECT team_id, user_id, role FROM team_members WHERE team_id = ? AND user_id = ?')
    .get(teamId, userId) as TeamMembership | undefined;
  return row ?? null;
}

const ROLE_WEIGHT: Record<TeamRole, number> = {
  viewer: 1,
  member: 2,
  qa_lead: 3,
  admin: 4,
  owner: 5,
};

export function hasRole(membership: TeamMembership | null, minRole: TeamRole): boolean {
  if (!membership) return false;
  return ROLE_WEIGHT[membership.role] >= ROLE_WEIGHT[minRole];
}

export function logAudit(
  teamId: string | null,
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  meta: Record<string, unknown> = {}
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, team_id, user_id, action, entity_type, entity_id, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(randomId('aud'), teamId, userId, action, entityType, entityId, JSON.stringify(meta), nowIso());
}
