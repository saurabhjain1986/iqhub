import { db, nowIso } from './db.js';
import { encryptJson, hashPassword, randomId } from './crypto.js';
import { PORT } from './config.js';

export function seedIfEmpty(): void {
  const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  const now = nowIso();
  const demoUserId = randomId('usr');
  const otherUserId = randomId('usr');

  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
    demoUserId,
    'demo@iqhub.local',
    'Maya Nair',
    hashPassword('DemoPass123!'),
    now
  );
  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
    otherUserId,
    'lead@iqhub.local',
    'Arjun Mehta',
    hashPassword('LeadPass123!'),
    now
  );

  // Team 1: User belongs here as Owner
  const team1Id = randomId('tm');
  db.prepare('INSERT INTO teams (id, name, slug, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    team1Id,
    'Commerce QA Team',
    'commerce-qa',
    'End-to-end automated regression, visual baselines, analytics auditing, and security scanning for web storefronts.',
    demoUserId,
    now
  );
  db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(
    team1Id,
    demoUserId,
    'owner',
    now
  );
  db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(
    team1Id,
    otherUserId,
    'qa_lead',
    now
  );

  // Team 2: Discoverable team so user can test Request Access workflow on Screen 2
  const team2Id = randomId('tm');
  db.prepare('INSERT INTO teams (id, name, slug, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    team2Id,
    'Platform Mobile QA',
    'platform-mobile-qa',
    'Mobile web, accessibility compliance, and API gateway QA workspace.',
    otherUserId,
    now
  );
  db.prepare('INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(
    team2Id,
    otherUserId,
    'owner',
    now
  );

  // Demo Project under Commerce QA Team pointing at built-in AcmeCloud Demo Site
  const projectId = randomId('prj');
  db.prepare(
    `INSERT INTO projects (id, team_id, name, description, tags_json, settings_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?)`
  ).run(
    projectId,
    team1Id,
    'AcmeCloud Storefront',
    'Pre-seeded project pointed at the built-in AcmeCloud demo site (/demo/prod and /demo/qa) so you can run real Playwright Content, Visual, Tag Audit, and Accessibility checks immediately.',
    JSON.stringify(['storefront', 'web', 'demo']),
    demoUserId,
    now,
    now
  );

  const demoBase = `http://127.0.0.1:${PORT}/demo`;
  const envs = [
    { name: 'Dev', baseUrl: `${demoBase}/qa`, isProd: 0, basic: null },
    { name: 'QA', baseUrl: `${demoBase}/qa`, isProd: 0, basic: encryptJson({ username: 'qa_bot', password: 'demo-secret-password' }) },
    { name: 'UAT', baseUrl: `${demoBase}/prod`, isProd: 0, basic: null },
    { name: 'Production', baseUrl: `${demoBase}/prod`, isProd: 1, basic: null },
  ];

  envs.forEach((e, idx) => {
    db.prepare(
      `INSERT INTO project_environments
        (id, project_id, name, base_url, is_production, browserstack_local, basic_auth_encrypted, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(randomId('env'), projectId, e.name, e.baseUrl, e.isProd, e.basic, idx, now);
  });

  const urls = [
    { path: '/', label: 'Home Landing' },
    { path: '/pricing', label: 'Pricing Plans' },
    { path: '/contact', label: 'Contact Sales' },
  ];
  for (const u of urls) {
    db.prepare(
      'INSERT INTO project_urls (id, project_id, path, label, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    ).run(randomId('url'), projectId, u.path, u.label, now);
  }

  // Seed sample Tag Audit rules
  db.prepare(
    `INSERT INTO tag_rules (id, project_id, name, vendor, event_name, url_pattern, required_params_json, trigger_type, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    randomId('trl'),
    projectId,
    'Global Page View',
    'gtm',
    'page_view',
    '*',
    JSON.stringify(['page_name', 'page_type', 'environment']),
    'page_load',
    now
  );
  db.prepare(
    `INSERT INTO tag_rules (id, project_id, name, vendor, event_name, url_pattern, required_params_json, trigger_type, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    randomId('trl'),
    projectId,
    'Pricing Plan Selection',
    'gtm',
    'cta_click',
    '/pricing',
    JSON.stringify(['element_id']),
    'interaction',
    now
  );

  // Add a sample pending access request in Platform Mobile QA isn't needed; add a sample project there so team isolation is verifiable
  const privatePrjId = randomId('prj');
  db.prepare(
    `INSERT INTO projects (id, team_id, name, description, tags_json, settings_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?)`
  ).run(
    privatePrjId,
    team2Id,
    'iOS Checkout WebView',
    'Restricted to Platform Mobile QA team members.',
    JSON.stringify(['mobile', 'checkout']),
    otherUserId,
    now,
    now
  );

  console.log('[iQHub] Seeded demo data (login: demo@iqhub.local / DemoPass123!)');
}
