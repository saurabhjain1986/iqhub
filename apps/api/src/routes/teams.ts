import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db, nowIso } from '../lib/db.js';
import { encryptJson, randomId } from '../lib/crypto.js';
import { getMembership, hasRole, logAudit, requireAuth, TeamRole } from '../lib/auth.js';

const createTeamSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().max(400).optional().default(''),
});

const requestAccessSchema = z.object({
  note: z.string().max(300).optional().default(''),
});

const reviewRequestSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  role: z.enum(['admin', 'qa_lead', 'member', 'viewer']).optional().default('member'),
});

const integrationSchema = z.object({
  provider: z.enum(['browserstack', 'snyk', 'llm']),
  config: z.record(z.string(), z.unknown()),
});

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'team';
}

export async function teamRoutes(app: FastifyInstance): Promise<void> {
  // List teams current user belongs to
  app.get('/api/teams', { preHandler: requireAuth }, async (req) => {
    const userId = req.authUser!.id;
    const myTeams = db
      .prepare(
        `SELECT t.*, tm.role, tm.joined_at,
                (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS member_count,
                (SELECT COUNT(*) FROM projects p WHERE p.team_id = t.id) AS project_count,
                (SELECT COUNT(*) FROM team_access_requests r WHERE r.team_id = t.id AND r.status = 'pending') AS pending_requests
         FROM teams t
         JOIN team_members tm ON tm.team_id = t.id
         WHERE tm.user_id = ?
         ORDER BY t.created_at DESC`
      )
      .all(userId);

    const pendingMine = db
      .prepare(
        `SELECT r.id, r.team_id, r.note, r.status, r.created_at, t.name AS team_name, t.slug AS team_slug
         FROM team_access_requests r
         JOIN teams t ON t.id = r.team_id
         WHERE r.user_id = ? AND r.status = 'pending'
         ORDER BY r.created_at DESC`
      )
      .all(userId);

    return { teams: myTeams, myPendingRequests: pendingMine };
  });

  // Discover existing teams to request access (no project/member secrets exposed)
  app.get('/api/teams/discover', { preHandler: requireAuth }, async (req) => {
    const userId = req.authUser!.id;
    const q = String((req.query as { q?: string }).q || '').trim().toLowerCase();
    const rows = db
      .prepare(
        `SELECT t.id, t.name, t.slug, t.description,
                (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS member_count,
                (SELECT r.status FROM team_access_requests r WHERE r.team_id = t.id AND r.user_id = ? AND r.status = 'pending' LIMIT 1) AS request_status
         FROM teams t
         WHERE NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = ?)
         ORDER BY t.name ASC`
      )
      .all(userId, userId) as Array<{ name: string; slug: string; description: string }>;

    const filtered = q
      ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q) || r.description.toLowerCase().includes(q))
      : rows;

    return { teams: filtered };
  });

  // Create team (creator becomes owner)
  app.post('/api/teams', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = createTeamSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid team data' });
    }
    const baseSlug = slugify(parsed.data.name);
    let slug = baseSlug;
    let suffix = 1;
    while (db.prepare('SELECT id FROM teams WHERE slug = ?').get(slug)) {
      suffix++;
      slug = `${baseSlug}-${suffix}`;
    }

    const teamId = randomId('tm');
    const now = nowIso();
    db.prepare(
      'INSERT INTO teams (id, name, slug, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(teamId, parsed.data.name.trim(), slug, parsed.data.description.trim(), req.authUser!.id, now);
    db.prepare(
      'INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
    ).run(teamId, req.authUser!.id, 'owner', now);

    logAudit(teamId, req.authUser!.id, 'team.created', 'team', teamId, { name: parsed.data.name });

    return reply.code(201).send({
      team: { id: teamId, name: parsed.data.name.trim(), slug, description: parsed.data.description.trim(), role: 'owner' },
    });
  });

  // Request access to an existing team
  app.post('/api/teams/:teamId/request-access', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const parsed = requestAccessSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid request note' });

    const team = db.prepare('SELECT id, name FROM teams WHERE id = ?').get(teamId) as { id: string; name: string } | undefined;
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    if (getMembership(teamId, req.authUser!.id)) {
      return reply.code(409).send({ error: 'You are already a member of this team' });
    }
    const existing = db
      .prepare("SELECT id FROM team_access_requests WHERE team_id = ? AND user_id = ? AND status = 'pending'")
      .get(teamId, req.authUser!.id);
    if (existing) {
      return reply.code(409).send({ error: 'Access request is already pending approval' });
    }

    const reqId = randomId('req');
    db.prepare(
      'INSERT INTO team_access_requests (id, team_id, user_id, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(reqId, teamId, req.authUser!.id, parsed.data.note.trim(), 'pending', nowIso());

    logAudit(teamId, req.authUser!.id, 'team.access_requested', 'team_access_request', reqId);
    return reply.code(201).send({ id: reqId, status: 'pending', message: `Access requested for ${team.name}` });
  });

  // Team detail (members, pending requests, integrations summary)
  app.get('/api/teams/:teamId', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const membership = getMembership(teamId, req.authUser!.id);
    if (!membership) return reply.code(403).send({ error: 'You do not have access to this team' });

    const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
    const members = db
      .prepare(
        `SELECT u.id, u.name, u.email, tm.role, tm.joined_at
         FROM team_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.team_id = ?
         ORDER BY tm.joined_at ASC`
      )
      .all(teamId);

    const requests = hasRole(membership, 'admin')
      ? db
          .prepare(
            `SELECT r.id, r.user_id, r.note, r.status, r.created_at, u.name AS user_name, u.email AS user_email
             FROM team_access_requests r
             JOIN users u ON u.id = r.user_id
             WHERE r.team_id = ? AND r.status = 'pending'
             ORDER BY r.created_at DESC`
          )
          .all(teamId)
      : [];

    // NEVER return decrypted API keys — only provider metadata & configured status
    const integrations = db
      .prepare('SELECT provider, public_meta_json, updated_at FROM team_integrations WHERE team_id = ?')
      .all(teamId) as Array<{ provider: string; public_meta_json: string; updated_at: string }>;

    return {
      team,
      myRole: membership.role,
      members,
      pendingRequests: requests,
      integrations: integrations.map((i) => ({
        provider: i.provider,
        configured: true,
        meta: JSON.parse(i.public_meta_json || '{}'),
        updatedAt: i.updated_at,
      })),
    };
  });

  // Approve or reject access request (Admin/Owner only)
  app.post('/api/teams/:teamId/requests/:requestId/review', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId, requestId } = req.params as { teamId: string; requestId: string };
    const membership = getMembership(teamId, req.authUser!.id);
    if (!hasRole(membership, 'admin')) {
      return reply.code(403).send({ error: 'Only team admins or owners can review access requests' });
    }
    const parsed = reviewRequestSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid review payload' });

    const reqRow = db
      .prepare("SELECT * FROM team_access_requests WHERE id = ? AND team_id = ? AND status = 'pending'")
      .get(requestId, teamId) as { id: string; user_id: string } | undefined;
    if (!reqRow) return reply.code(404).send({ error: 'Pending request not found' });

    const now = nowIso();
    const newStatus = parsed.data.decision === 'approve' ? 'approved' : 'rejected';
    db.prepare(
      'UPDATE team_access_requests SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
    ).run(newStatus, req.authUser!.id, now, requestId);

    if (newStatus === 'approved') {
      db.prepare(
        `INSERT INTO team_members (team_id, user_id, role, joined_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role`
      ).run(teamId, reqRow.user_id, parsed.data.role as TeamRole, now);
    }

    logAudit(teamId, req.authUser!.id, `team.request_${newStatus}`, 'team_access_request', requestId, {
      targetUserId: reqRow.user_id,
      role: parsed.data.role,
    });

    return { ok: true, status: newStatus };
  });

  // Save encrypted team integration credentials (BrowserStack / Snyk / optional LLM)
  app.put('/api/teams/:teamId/integrations', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const membership = getMembership(teamId, req.authUser!.id);
    if (!hasRole(membership, 'admin')) {
      return reply.code(403).send({ error: 'Only team admins or owners can update integrations' });
    }
    const parsed = integrationSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid integration payload' });

    const { provider, config } = parsed.data;
    const publicMeta: Record<string, unknown> = {};
    if (provider === 'browserstack') {
      publicMeta.usernameHint = typeof config.username === 'string' ? config.username.slice(0, 4) + '••••' : '';
      publicMeta.localEnabled = Boolean(config.localEnabled);
    } else if (provider === 'snyk') {
      publicMeta.providerMode = config.providerMode || 'probely_api';
      publicMeta.region = config.region || 'US';
      publicMeta.orgId = config.orgId || '';
      publicMeta.baseUrl = config.baseUrl || '';
    } else if (provider === 'llm') {
      publicMeta.llmProvider = config.llmProvider || 'openai';
    }

    db.prepare(
      `INSERT INTO team_integrations (id, team_id, provider, config_encrypted, public_meta_json, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(team_id, provider) DO UPDATE SET
         config_encrypted = excluded.config_encrypted,
         public_meta_json = excluded.public_meta_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(randomId('int'), teamId, provider, encryptJson(config), JSON.stringify(publicMeta), req.authUser!.id, nowIso());

    logAudit(teamId, req.authUser!.id, 'team.integration_updated', 'integration', provider);
    return { ok: true, provider, meta: publicMeta };
  });

  app.delete('/api/teams/:teamId/integrations/:provider', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId, provider } = req.params as { teamId: string; provider: string };
    const membership = getMembership(teamId, req.authUser!.id);
    if (!hasRole(membership, 'admin')) return reply.code(403).send({ error: 'Admin permission required' });
    db.prepare('DELETE FROM team_integrations WHERE team_id = ? AND provider = ?').run(teamId, provider);
    logAudit(teamId, req.authUser!.id, 'team.integration_removed', 'integration', provider);
    return { ok: true };
  });

  // Update member role
  app.patch('/api/teams/:teamId/members/:userId', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId, userId } = req.params as { teamId: string; userId: string };
    const membership = getMembership(teamId, req.authUser!.id);
    if (!hasRole(membership, 'admin')) return reply.code(403).send({ error: 'Admin permission required' });
    const parsed = z.object({ role: z.enum(['admin', 'qa_lead', 'member', 'viewer']) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid role' });
    db.prepare('UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ? AND role != ?').run(
      parsed.data.role,
      teamId,
      userId,
      'owner'
    );
    return { ok: true };
  });
}
