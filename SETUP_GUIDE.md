# iQHub Setup Guide (No Coding Experience Needed)

This guide explains how to run **iQHub** on your own computer or host it on a server for your QA team using **Docker** — step by step, in plain English.

---

## What is Docker? (Quick Overview)
Think of Docker like a shipping container for software. Instead of manually installing Node.js, Chrome, databases, and dozens of helper libraries, Docker packages **everything iQHub needs** into one neat box that runs identically on Windows, Mac, and Linux servers.

---

## Part 1: Run iQHub on Your Own Computer (Local Setup)

### Step 1 — Install Docker Desktop
1. Go to [https://www.docker.com/products/docker-desktop/](https://www.docker.com/products/docker-desktop/).
2. Download the version for your computer (**Windows**, **Mac (Apple Silicon / Intel)**, or **Linux**).
3. Run the installer and follow the on-screen prompts (keep default options).
4. **Open Docker Desktop** and wait until the bottom-left corner says **Engine running** (green).

*(Tip for Windows users: if Docker asks to install or update WSL 2, click **Yes** and restart your PC when prompted.)*

### Step 2 — Download iQHub
Choose whichever option is easiest for you:

- **Option A (No Git needed — Easiest):**
  1. Open this repository page on GitHub.
  2. Click the green **`<> Code`** button → click **Download ZIP**.
  3. Unzip the downloaded file to a simple folder (for example, `Documents/iqhub`).

- **Option B (Using Git):**
  Open a terminal/command prompt and run:
  ```bash
  git clone https://github.com/saurabhjain1986/iqhub.git
  cd iqhub
  ```

### Step 3 — Start iQHub with One Command
1. Open your **Terminal** (Mac/Linux) or **PowerShell / Command Prompt** (Windows).
2. Move into the unzipped `iqhub` folder. For example:
   - Mac/Linux: `cd ~/Documents/iqhub`
   - Windows: `cd $HOME\Documents\iqhub`
3. Run this single command:
   ```bash
   docker compose up -d --build
   ```
4. **Wait 2–4 minutes** the very first time. Docker is downloading Chrome and packaging iQHub inside your container. Next time you start it, it will take only a few seconds.

### Step 4 — Open iQHub in Your Browser
1. Open Chrome, Edge, Firefox, or Safari.
2. Go to: **[http://localhost:4100](http://localhost:4100)**
3. You should see the **iQHub Sign In** screen!
4. To try it right away, click the **Fill** button inside the **Demo workspace** box (or type):
   - **Email:** `demo@iqhub.local`
   - **Password:** `DemoPass123!`
5. Click **Sign in**, choose **Commerce QA Team**, open **AcmeCloud Storefront**, and try running any of the 5 testing tiles!

*(You can also click **Create account** to register your own admin account and create your own team.)*

---

## Part 2: Host iQHub on a Server for Your QA Team

If you want your whole QA team to access iQHub from their browsers using a shared link (like `https://iqhub.yourcompany.com`), follow these steps on a cloud server or company Linux VM.

### Recommended Minimum Server Size
- **CPU:** 2 vCPUs
- **Memory (RAM):** 4 GB (Playwright/Chrome uses memory while taking screenshots)
- **Disk:** 25 GB+ (screenshots and baselines are saved over time)
- **OS:** Ubuntu 22.04 or 24.04 LTS

*(Good beginner-friendly providers: DigitalOcean Droplet, AWS Lightsail / EC2, Azure VM, Google Compute Engine, or Hetzner Cloud.)*

### Step 1 — Install Docker on the Server
Connect to your server (via your provider's web console or SSH) and run:
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```
Log out and log back in once so your user can run Docker without `sudo`.

### Step 2 — Download iQHub & Configure Settings
```bash
git clone https://github.com/saurabhjain1986/iqhub.git
cd iqhub
cp .env.example .env
```

Generate a strong secret encryption key (this protects saved Basic Auth passwords, BrowserStack keys, and Snyk tokens):
```bash
openssl rand -hex 32
```
Copy the random 64-character string it prints, open `.env` (`nano .env`), and update:
```env
IQHUB_MASTER_KEY=<paste-your-64-character-key-here>
IQHUB_PUBLIC_URL=https://iqhub.yourcompany.com
WEB_ORIGIN=https://iqhub.yourcompany.com
IQHUB_COOKIE_SECURE=true
# Optional: set to 0 on public internet servers to block scanning internal/localhost IPs
IQHUB_ALLOW_LOCAL_TARGETS=0
```
Press `Ctrl+O` then `Enter` to save, and `Ctrl+X` to exit `nano`.

### Step 3 — Start iQHub
```bash
docker compose up -d --build
```
Check that it is healthy:
```bash
docker compose ps
```
You should see `iqhub` with status **`Up (healthy)`**.

### Step 4 — Give It a Secure HTTPS Web Address (Recommended)
Ask your IT/DevOps team to point a domain (e.g., `iqhub.yourcompany.com`) to your server's IP address, and place a reverse proxy with automatic SSL in front of port `4100`:

- **Easiest option (Caddy — automatic free HTTPS certificates):**
  Install Caddy on the server, put this in `/etc/caddy/Caddyfile`:
  ```text
  iqhub.yourcompany.com {
      reverse_proxy localhost:4100
  }
  ```
  Then reload Caddy (`sudo systemctl reload caddy`). Done!

- **No public domain? Internal testing only?**
  Skip HTTPS temporarily by leaving `IQHUB_COOKIE_SECURE=false` and `IQHUB_PUBLIC_URL=http://<SERVER_IP>:4100`, and open port `4100` only inside your company VPN/firewall.

> **Important Security Tip:** Before inviting your whole team on a live server, change or delete the seeded demo account password by creating your own Team Owner account and rotating credentials. Keep `IQHUB_MASTER_KEY` backed up somewhere safe (like a password manager) — if you lose it, previously saved Basic Auth and API tokens will need to be re-entered.

---

## Part 3: Connecting Your Team's Existing Licenses

Once signed in as a Team **Owner** or **Admin**:
1. Go to **Teams** (top-left logo).
2. Click the **gear icon** on your team card.
3. Click the **Integration Vault** tab:
   - **BrowserStack Accessibility:** Enter your BrowserStack **Username** and **Access Key**, check **BrowserStack Local** if scanning private internal URLs, and click **Save BrowserStack**.
   - **Snyk DAST:** Choose either **Snyk API & Web (Probely REST API)** or **Snyk Regional REST API**, paste your API token, and click **Save Snyk Credentials**.

All keys are encrypted with AES-256-GCM before being stored and are never shown again in plaintext.

---

## Part 4: Everyday Commands (Cheat Sheet)

Run these commands inside the `iqhub` folder:

| What you want to do | Command |
|---|---|
| **Start iQHub** (after restarting PC) | `docker compose up -d` |
| **Stop iQHub** | `docker compose down` |
| **Check if it is running** | `docker compose ps` |
| **View live logs** (press `Ctrl+C` to exit) | `docker compose logs -f iqhub` |
| **Update to the latest version** | `git pull && docker compose up -d --build` |
| **Back up all data** (users, baselines, screenshots) | `docker run --rm -v iqhub_iqhub_data:/data -v $(pwd):/backup alpine tar czf /backup/iqhub-backup.tar.gz -C /data .` |

*(Your data is stored safely in a Docker volume named `iqhub_data`, so stopping or updating the container will **not** delete your teams, projects, or baselines.)*

---

## Troubleshooting

- **"docker: command not found" or "Cannot connect to the Docker daemon"**
  Make sure **Docker Desktop** is installed and currently open (green "Engine running" icon).
- **"Port 4100 is already in use"**
  Another app is using port `4100`. Open (or create) `.env`, add `PORT=4200`, restart with `docker compose up -d`, and visit `http://localhost:4200`.
- **Login succeeds but immediately returns to Sign In on an HTTP server**
  Check that `IQHUB_COOKIE_SECURE=false` in `.env` when accessing via `http://` (only set `true` when using `https://`).
- **Scans against internal QA/UAT sites fail on a cloud server**
  If your QA/UAT sites are behind a company VPN or firewall, run iQHub on a server **inside your company network/VPN**, or configure **BrowserStack Local** / **Snyk Scanning Agent**.
- **Visual or Content checks time out**
  Ensure the Docker container has at least 2–4 GB of RAM available (in Docker Desktop → Settings → Resources).
