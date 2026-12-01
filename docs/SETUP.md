# Setup guide

Two parts: run it on your computer first, then (optionally) put it online. Do the first part completely before the second.

## Part 1: run it locally

### What you need installed
- **Node.js 20.12 or newer** (`node -v` to check). Get it from nodejs.org if needed.
- **Git** (`git --version`).

### 1. Get the code
Unzip the project and open the folder in VS Code, or clone your repo once you have pushed it:

```bash
cd support-desk
```

### 2. Install everything
```bash
npm run install:all
```
This installs the server and client packages. It takes a minute or two.

### 3. Create your database
1. In the Neon dashboard open your project and click **Connect**.
2. Copy the connection string (it starts with `postgresql://`). The "pooled" one is fine.
3. Do not paste it into chats, commits, or screenshots. It only goes into the `.env` file in the next step.

### 4. Create `server/.env`
```bash
cp server/.env.example server/.env
```
Open `server/.env` and set:
- `DATABASE_URL` to your Neon string.
- `JWT_SECRET` to a long random value. Generate one with:
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

Leave the email lines blank for now. Without them, emails are printed in the server terminal (look for `[email:dev]`), which is enough for testing.

`.env` is already in `.gitignore`, so it will never be committed.

### 5. Load the demo data
```bash
npm run seed
```
This creates the tables and a fictional company with 5 staff, 14 customers, and 140 tickets with realistic history. It prints the demo logins and a widget key. You can run it again any time to reset the demo.

### 6. Start both servers
Use two terminals.
```bash
npm run dev:server     # API on http://localhost:4000
npm run dev:client     # app on http://localhost:5173
```
Open http://localhost:5173 and click one of the demo accounts. Continue with `docs/TESTING.md`.

## Part 2: email (optional, but it is the best demo)

You need one Gmail account that is only used for support.

1. Turn on **2-Step Verification** (Google Account, Security).
2. Create an **App password** (Security, 2-Step Verification, App passwords). Copy the 16 characters.
3. In Gmail, go to Settings, **See all settings**, **Forwarding and POP/IMAP**, and set IMAP to **Enabled**.
4. In `server/.env` fill in `SMTP_USER` (the Gmail address) and `SMTP_PASS` (the app password). Leave the IMAP lines blank; they reuse these.
5. Set `DEFAULT_ORG_SLUG=northwind` so unaddressed emails go to the demo company.
6. Check it works: `npm --prefix server run check:email`. Each line should say `OK`. If not, it tells you what to fix.
7. Restart `npm run dev:server`.

Now email `yourname@gmail.com` (or `yourname+northwind@gmail.com`) from another account. Within about a minute a ticket appears. Reply to the notification you get and the reply attaches to the same ticket.

## Part 3: put it online (all free)

Order matters: the API needs to exist before the frontend can point at it.

### A. Push to GitHub
```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/Makai-Maetani/support-desk.git
git push -u origin main
```
Before pushing, run `git status` and make sure `.env` is not listed.

### B. API on Render
1. Render dashboard, **New**, **Blueprint**, pick the repo. It reads `render.yaml`.
2. Fill in the prompted values:
   - `DATABASE_URL`: your Neon string
   - `CLIENT_URL`: your future Cloudflare address, for example `https://support-desk.pages.dev` (you can fix it after step C)
   - `PUBLIC_API_URL`: the Render address, for example `https://support-desk-api.onrender.com`
   - `SMTP_USER`, `SMTP_PASS` (your Gmail address and app password, used to read the support inbox), `DEFAULT_ORG_SLUG`
   - `BREVO_API_KEY` and `MAIL_FROM` for outgoing email (see "Email on Render" below)
3. Deploy. The API creates its own tables on first start. Check `https://YOUR-API.onrender.com/api/health`.
4. To load the demo data on the live database, run `npm run seed` locally with `DATABASE_URL` set to the same Neon database.

#### Email on Render
Render's free plan blocks the ports Gmail's SMTP uses, so outgoing email would silently fail there. Reading the inbox still works (it uses a different port). Send through Brevo's web API instead:
1. Sign up free at brevo.com (300 emails a day).
2. Settings, **SMTP & API**, **API Keys**: generate a key and copy it.
3. Senders, Domains & Dedicated IPs, **Senders**: add your support Gmail address and click the verification link Brevo emails you.
4. On Render set `BREVO_API_KEY` to the key and `MAIL_FROM` to that verified address, then redeploy.
5. Test it from your computer first by putting both values in `server/.env` and running `npm --prefix server run check:email`.

Emails sent "from" a Gmail address can land in spam. That is fine for a demo; a custom domain fixes it.

### C. Frontend on Cloudflare Pages
1. Workers and Pages, **Create**, **Pages**, connect the GitHub repo.
2. Settings: root directory `client`, build command `npm run build`, output directory `dist`.
3. Environment variables: `VITE_API_URL` = your Render URL (no trailing slash), `VITE_SHOW_DEMO` = `true`.
4. Deploy. Then go back to Render and make sure `CLIENT_URL` matches the Pages address exactly. Redeploy the API if you changed it.

### D. Keep the free API awake
Render's free plan sleeps after 15 minutes idle, and sleeping pauses the background jobs. Create a free monitor at uptimerobot.com that requests `https://YOUR-API.onrender.com/api/health` every 5 minutes.

### E. Final check
Open the Pages address, log in with a demo account, and create a ticket. Try the widget demo at `https://YOUR-API.onrender.com/widget-demo.html?key=pk_live_...` (the key is in Settings, "Website and API").
