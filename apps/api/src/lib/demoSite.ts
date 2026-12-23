import { FastifyInstance } from 'fastify';

/**
 * Built-in Demo Storefront site served at /demo/prod and /demo/qa
 * so QA users can immediately run REAL Playwright Content, Visual, Tag Audit,
 * and Accessibility checks out of the box and inspect real diffs & findings.
 */
function renderPage(env: 'prod' | 'qa', page: 'home' | 'pricing' | 'contact'): string {
  const isQa = env === 'qa';
  const base = `/demo/${env}`;
  const accent = isQa ? '#0f766e' : '#1d4ed8';
  const badge = isQa ? 'QA Build v2.4.1' : 'Production v2.4.0';

  const nav = `
    <nav style="display:flex;align-items:center;justify-content:space-between;padding:18px 40px;border-bottom:1px solid #e2e8f0;background:#fff;">
      <a href="${base}/" style="font-weight:700;font-size:18px;color:#0f172a;text-decoration:none;">AcmeCloud</a>
      <div style="display:flex;gap:24px;align-items:center;">
        <a href="${base}/" data-track="nav_home" style="color:#334155;text-decoration:none;">Home</a>
        <a href="${base}/pricing" data-track="nav_pricing" style="color:#334155;text-decoration:none;">Pricing</a>
        <a href="${base}/contact" data-track="nav_contact" style="color:#334155;text-decoration:none;">Contact</a>
        ${isQa ? `<a href="${base}/changelog" style="color:#334155;text-decoration:none;">Release Notes</a>` : ''}
        <button id="header-cta" data-track="header_trial" style="background:${accent};color:#fff;border:0;padding:10px 18px;border-radius:6px;font-weight:600;cursor:pointer;">
          ${isQa ? 'Start 30-Day Trial' : 'Start Free Trial'}
        </button>
      </div>
    </nav>`;

  let main = '';
  if (page === 'home') {
    main = `
      <main style="max-width:1040px;margin:0 auto;padding:56px 24px;">
        <p style="font-size:13px;font-weight:600;color:${accent};margin-bottom:12px;">${badge}</p>
        <h1 style="font-size:44px;line-height:1.15;color:#0f172a;margin:0 0 16px;">
          ${isQa ? 'Ship cloud releases with total confidence' : 'Ship reliable cloud releases faster'}
        </h1>
        <p style="font-size:18px;color:#475569;max-width:660px;line-height:1.6;margin:0 0 28px;">
          AcmeCloud helps engineering and QA teams automate deployment checks, monitor latency across global regions, and catch regressions before customers notice.
        </p>
        <div style="display:flex;gap:14px;margin-bottom:48px;">
          <button id="hero-get-started" style="background:${accent};color:#fff;border:0;padding:12px 22px;border-radius:6px;font-size:15px;font-weight:600;cursor:pointer;">Get Started</button>
          <a href="${base}/pricing" style="padding:12px 22px;border:1px solid #cbd5e1;border-radius:6px;color:#0f172a;text-decoration:none;font-weight:600;">View Pricing</a>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;">
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:24px;">
            <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48'%3E%3Crect width='48' height='48' rx='8' fill='%23dbeafe'/%3E%3C/svg%3E" ${isQa ? '' : 'alt="Global edge icon"'} />
            <h2 style="font-size:18px;color:#0f172a;margin:12px 0 8px;">Global Edge Delivery</h2>
            <p style="font-size:14px;color:#64748b;line-height:1.5;">Serve static and dynamic workloads from ${isQa ? '45' : '38'} low-latency edge regions worldwide.</p>
          </div>
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:24px;">
            <h2 style="font-size:18px;color:#0f172a;margin:0 0 8px;">Zero-Downtime Rollouts</h2>
            <p style="font-size:14px;color:#64748b;line-height:1.5;">Blue-green deployment pipelines with instant health checks and automatic rollback.</p>
          </div>
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:24px;">
            <h2 style="font-size:18px;color:#0f172a;margin:0 0 8px;">Enterprise Audit Trails</h2>
            <p style="font-size:14px;color:${isQa ? '#94a3b8' : '#64748b'};line-height:1.5;">Track every config update, deployment event, and access approval in one immutable log.</p>
          </div>
        </div>
      </main>`;
  } else if (page === 'pricing') {
    main = `
      <main style="max-width:1040px;margin:0 auto;padding:56px 24px;">
        <h1 style="font-size:38px;color:#0f172a;margin:0 0 12px;">Transparent pricing for every team</h1>
        <p style="font-size:16px;color:#475569;margin:0 0 36px;">Start free and upgrade as your release velocity grows.</p>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;">
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:28px;">
            <h2 style="margin:0 0 8px;">Starter</h2>
            <p style="font-size:32px;font-weight:700;margin:0 0 12px;">$0<span style="font-size:14px;color:#64748b;">/mo</span></p>
            <p style="color:#64748b;font-size:14px;">Up to 3 environments and 5 team members.</p>
            <button data-track="plan_starter" style="width:100%;margin-top:16px;padding:10px;border:1px solid #cbd5e1;background:#fff;border-radius:6px;cursor:pointer;">Choose Starter</button>
          </div>
          <div style="background:#fff;border:2px solid ${accent};border-radius:10px;padding:28px;">
            <h2 style="margin:0 0 8px;">Growth</h2>
            <p style="font-size:32px;font-weight:700;margin:0 0 12px;">${isQa ? '$149' : '$129'}<span style="font-size:14px;color:#64748b;">/mo</span></p>
            <p style="color:#64748b;font-size:14px;">Unlimited checks, visual baselines, and Slack alerts.</p>
            <button id="plan-growth-btn" style="width:100%;margin-top:16px;padding:10px;border:0;background:${accent};color:#fff;border-radius:6px;font-weight:600;cursor:pointer;">Choose Growth</button>
          </div>
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:28px;">
            <h2 style="margin:0 0 8px;">Enterprise</h2>
            <p style="font-size:32px;font-weight:700;margin:0 0 12px;">Custom</p>
            <p style="color:#64748b;font-size:14px;">Dedicated VPC runners, SSO, and 99.99% SLA.</p>
            <a href="${base}/contact" style="display:block;text-align:center;margin-top:16px;padding:10px;border:1px solid #cbd5e1;color:#0f172a;text-decoration:none;border-radius:6px;">Contact Sales</a>
          </div>
        </div>
      </main>`;
  } else {
    main = `
      <main style="max-width:680px;margin:0 auto;padding:56px 24px;">
        <h1 style="font-size:36px;color:#0f172a;margin:0 0 12px;">Talk to our solutions team</h1>
        <p style="font-size:16px;color:#475569;margin:0 0 28px;">Questions about migration, security reviews, or annual billing? Send us a note.</p>
        <form style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:28px;display:flex;flex-direction:column;gap:16px;">
          <div>
            <label for="contact-name" style="display:block;font-weight:600;margin-bottom:6px;">Full name</label>
            <input id="contact-name" type="text" placeholder="Alex Rivera" style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box;" />
          </div>
          <div>
            ${isQa ? '' : '<label for="contact-email" style="display:block;font-weight:600;margin-bottom:6px;">Work email</label>'}
            <input id="contact-email" type="email" placeholder="alex@company.com" style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box;" />
          </div>
          <button type="submit" style="background:${accent};color:#fff;border:0;padding:12px;border-radius:6px;font-weight:600;cursor:pointer;">Request Demo</button>
        </form>
      </main>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AcmeCloud — ${page.charAt(0).toUpperCase() + page.slice(1)} (${env.toUpperCase()})</title>
  <meta name="description" content="AcmeCloud ${page} page for automated QA verification in ${env} environment." />
  <script>
    window.dataLayer = window.dataLayer || [];
    window.google_tag_manager = { 'GTM-DEMO123': { dataLayer: window.dataLayer } };
    window.dataLayer.push({
      event: 'page_view',
      page_name: '${page}',
      page_type: '${page === 'home' ? 'landing' : page}',
      environment: '${env}',
      ${isQa ? "user_email: 'qa.tester@example.com', page_section: undefined," : ''}
    });
    ${isQa && page === 'home' ? "window.dataLayer.push({ event: 'page_view', page_name: 'home_duplicate' });" : ''}
    document.addEventListener('DOMContentLoaded', () => {
      document.querySelectorAll('[data-track]').forEach((el) => {
        el.addEventListener('click', (e) => {
          window.dataLayer.push({
            event: 'cta_click',
            element_id: el.getAttribute('data-track'),
            page_name: '${page}'
          });
        });
      });
    });
  </script>
</head>
<body style="margin:0;font-family:Inter,system-ui,sans-serif;background:#f8fafc;color:#0f172a;">
  ${nav}
  ${main}
  <footer style="text-align:center;padding:28px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;margin-top:40px;">
    © 2026 AcmeCloud Inc. · ${badge} · <a href="${base}/privacy" style="color:#475569;">Privacy</a>
  </footer>
</body>
</html>`;
}

export async function registerDemoSite(app: FastifyInstance): Promise<void> {
  for (const env of ['prod', 'qa'] as const) {
    app.get(`/demo/${env}`, async (_, reply) => reply.type('text/html').send(renderPage(env, 'home')));
    app.get(`/demo/${env}/`, async (_, reply) => reply.type('text/html').send(renderPage(env, 'home')));
    app.get(`/demo/${env}/pricing`, async (_, reply) => reply.type('text/html').send(renderPage(env, 'pricing')));
    app.get(`/demo/${env}/contact`, async (_, reply) => reply.type('text/html').send(renderPage(env, 'contact')));
  }
}
