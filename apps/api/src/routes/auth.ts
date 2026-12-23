import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db, nowIso } from '../lib/db.js';
import { hashPassword, randomId, randomToken, sha256, verifyPassword } from '../lib/crypto.js';
import {
  clearSessionCookie,
  createSession,
  getAuthFromRequest,
  logAudit,
  SESSION_COOKIE,
  setSessionCookie,
} from '../lib/auth.js';
import { PUBLIC_URL } from '../lib/config.js';

const registerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const forgotSchema = z.object({
  email: z.string().email(),
});

const resetSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(8).max(128),
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/me', async (req) => {
    const user = getAuthFromRequest(req);
    return { user };
  });

  app.post('/api/auth/register', async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid input' });
    }
    const email = parsed.data.email.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return reply.code(409).send({ error: 'An account with this email already exists' });
    }

    const userId = randomId('usr');
    const hash = hashPassword(parsed.data.password);
    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(userId, email, parsed.data.name.trim(), hash, nowIso());

    const session = createSession(userId);
    setSessionCookie(reply, session.token, session.expiresAt);
    logAudit(null, userId, 'user.register', 'user', userId, { email });

    return reply.code(201).send({
      user: { id: userId, email, name: parsed.data.name.trim() },
      token: session.token,
    });
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Valid email and password are required' });
    }
    const email = parsed.data.email.trim().toLowerCase();
    const user = db
      .prepare('SELECT id, email, name, password_hash FROM users WHERE email = ?')
      .get(email) as { id: string; email: string; name: string; password_hash: string } | undefined;

    if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const session = createSession(user.id);
    setSessionCookie(reply, session.token, session.expiresAt);
    logAudit(null, user.id, 'user.login', 'user', user.id);

    return {
      user: { id: user.id, email: user.email, name: user.name },
      token: session.token,
    };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const cookieToken = req.cookies?.[SESSION_COOKIE];
    if (cookieToken) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(cookieToken));
    }
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.post('/api/auth/forgot-password', async (req, reply) => {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Valid email is required' });
    }
    const email = parsed.data.email.trim().toLowerCase();
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;

    let devResetUrl: string | undefined;
    let devToken: string | undefined;

    if (user) {
      const token = randomToken(24);
      const expiresAt = new Date(Date.now() + 3600 * 1000).toISOString();
      db.prepare(
        'INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)'
      ).run(sha256(token), user.id, expiresAt);
      devToken = token;
      devResetUrl = `${PUBLIC_URL}/reset-password?token=${token}`;
      console.log(`[iQHub Auth] Password reset link for ${email}: ${devResetUrl}`);
      logAudit(null, user.id, 'user.password_reset_requested', 'user', user.id);
    }

    // Always return success message to avoid account enumeration; expose reset link only in non-production dev mode
    return {
      ok: true,
      message: 'If an account matches that email, a password reset link has been generated.',
      ...(process.env.NODE_ENV !== 'production' && devResetUrl
        ? { devNotice: 'SMTP not configured in local dev — use the direct link below:', devResetUrl, devToken }
        : {}),
    };
  });

  app.post('/api/auth/reset-password', async (req, reply) => {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid reset request' });
    }
    const tokenHash = sha256(parsed.data.token);
    const row = db
      .prepare('SELECT * FROM password_resets WHERE token_hash = ?')
      .get(tokenHash) as { token_hash: string; user_id: string; expires_at: string; used_at: string | null } | undefined;

    if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) {
      return reply.code(400).send({ error: 'Reset link is invalid or expired' });
    }

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(parsed.data.password), row.user_id);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE token_hash = ?').run(nowIso(), tokenHash);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    logAudit(null, row.user_id, 'user.password_reset_completed', 'user', row.user_id);

    return { ok: true, message: 'Password updated successfully. You can now sign in.' };
  });
}
