# iQHub — Multi-Team SaaS QA Automation Platform

iQHub unifies five automated QA testing workflows behind a single team-scoped dashboard:

1. **Content Testing** — Playwright DOM capture, normalization (CSS selector exclusions & regex masks), baseline snapshots, cross-environment hostname-normalized text & embedded link diffs, and baseline promotion.
2. **Visual Testing** — Percy-style multi-viewport screenshot capture (`desktop-1440`, `desktop-1920`, `tablet-768`, `mobile-390`, `mobile-412`), animation freezing, dynamic masking, `pixelmatch` diffing, interactive **Side-by-Side / Split Slider / Onion-Skin** review modes, and approval/promotion workflow.
3. **Tag Audit Testing** — GTM/GA4 & Adobe Analytics (`_satellite`, AppMeasurement, Alloy Web SDK, `/b/ss/`) inspection, safe non-destructive interactive element testing, duplicate & PII risk checks, custom tracking plan rules, and actionable code snippet suggestions.
4. **Accessibility Testing** — Wraps **BrowserStack Accessibility SDK** (`browserstack-node-sdk`, Spectra™ Rule Engine, `browserstack.yml` & Playwright spec generator, BrowserStack Local flag) with an automated `axe-core` WCAG 2.0/2.1/2.2 A/AA/AAA scanner for consolidated in-app reporting.
5. **Security Testing** — **Snyk DAST (Snyk API & Web / Probely & regional Snyk REST API)** integration supporting target mapping, scan profile selection, production active-scan safety guardrails, webhook sync (`POST /api/webhooks/snyk`), and findings triage. Runs in a clearly labeled **Simulated Preview Mode** until a live Snyk API token is configured.

---

## Easiest Way to Run (Docker)

> **New to Docker or not technical?** Follow our step-by-step **[SETUP_GUIDE.md](SETUP_GUIDE.md)** — it covers installing Docker Desktop, starting iQHub locally, hosting it on a server with HTTPS, backups, and troubleshooting in plain English.

```bash
docker compose up -d --build
```

Then open **`http://localhost:4100`** in your browser.

- **Pre-seeded Demo Account:** `demo@iqhub.local` / `DemoPass123!`
- **Built-in Demo Storefront:** `http://localhost:4100/demo/prod` and `http://localhost:4100/demo/qa` (lets you run real Content, Visual, Tag Audit, and Accessibility checks immediately).

---

## Connecting Live Licenses (Encrypted at Rest)

All credentials are encrypted using **AES-256-GCM** in the Team Integration Vault and never returned in plaintext by any API route:

1. Sign in as a team **Owner** or **Admin** on **Teams**.
2. Click the **gear icon** on your team card → **Integration Vault**.
3. Save credentials for **BrowserStack Accessibility** and/or **Snyk DAST** (`Snyk API & Web / Probely REST API` or `Snyk Regional REST API`).

---

## Local Development (Without Docker)

```bash
pnpm install
pnpm dev
```

- **Web App (Vite):** `http://localhost:5173`
- **API Server (Fastify):** `http://localhost:4100`

See [`.env.example`](.env.example) for environment variables and [`docker-compose.enterprise.yml`](docker-compose.enterprise.yml) for the optional PostgreSQL/Redis/MinIO scaling stack.
