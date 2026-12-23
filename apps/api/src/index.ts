import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { initSchema } from './lib/db.js';
import { seedIfEmpty } from './lib/seed.js';
import { PORT, WEB_DIST_DIR, WEB_ORIGIN, detectChromePath } from './lib/config.js';
import { authRoutes } from './routes/auth.js';
import { teamRoutes } from './routes/teams.js';
import { projectRoutes } from './routes/projects.js';
import { runRoutes } from './routes/runs.js';
import { registerDemoSite } from './lib/demoSite.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

async function main() {
  initSchema();
  seedIfEmpty();

  const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });

  await app.register(cookie);
  await app.register(cors, {
    origin: [WEB_ORIGIN, 'http://localhost:5173', 'http://127.0.0.1:5173', `http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`],
    credentials: true,
  });

  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'iQHub API',
    chromePath: detectChromePath() || null,
    servingWeb: fs.existsSync(path.join(WEB_DIST_DIR, 'index.html')),
    timestamp: new Date().toISOString(),
  }));

  await registerDemoSite(app);
  await authRoutes(app);
  await teamRoutes(app);
  await projectRoutes(app);
  await runRoutes(app);

  // Serve built React frontend in single-container production / Docker mode
  const hasWebDist = fs.existsSync(path.join(WEB_DIST_DIR, 'index.html'));
  if (hasWebDist) {
    app.setNotFoundHandler(async (req, reply) => {
      const reqPath = (req.raw.url || '/').split('?')[0];
      if (reqPath.startsWith('/api/') || reqPath.startsWith('/demo/')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return reply.code(404).send({ error: 'Not found' });
      }
      const cleanRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^\/+/, '');
      const candidate = path.resolve(WEB_DIST_DIR, cleanRel);
      if (
        cleanRel &&
        candidate.startsWith(WEB_DIST_DIR + path.sep) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
      ) {
        const ext = path.extname(candidate).toLowerCase();
        reply.header('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        if (cleanRel.startsWith('assets/')) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        }
        return reply.send(fs.createReadStream(candidate));
      }
      reply.header('Content-Type', 'text/html; charset=utf-8');
      return reply.send(fs.createReadStream(path.join(WEB_DIST_DIR, 'index.html')));
    });
  }

  await app.listen({ port: PORT, host: '0.0.0.0' });
  console.log(
    `[iQHub] Listening on http://localhost:${PORT} (Chrome: ${detectChromePath() || 'auto'}, WebUI: ${hasWebDist ? 'bundled' : 'separate dev server'})`
  );
}

main().catch((err) => {
  console.error('Fatal API startup error:', err);
  process.exit(1);
});
