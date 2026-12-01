# Support Desk

A help desk in the spirit of Zendesk or Freshdesk: customers open tickets (through the app, a website widget, an API, or plain email), agents work them against deadlines, and admins can see how fast and how well each person is doing.

It demonstrates the parts of a production web app that tutorials usually skip: multi-tenant data, permissions, background jobs, real-time updates, and business rules that interact with each other.

**Live demo:** https://support-desk-56f.pages.dev. Use the demo buttons on the login page. The first load can take up to a minute because the API runs on a free hosting plan.

<!-- Add screenshots here: dashboard, ticket detail, performance page -->

## What it does

**Tickets**
- Customers, agents, and admins, each with different permissions. Every organization's data is isolated from the others.
- Priorities, statuses, categories, comments, file attachments, and internal notes that customers never see.
- Search, filters, sorting, and pagination. Live updates over WebSockets, so a new ticket appears without a refresh.
- A full audit log: every status, priority, and assignment change is recorded with who did it and when.

**Automation**
- Each priority has response and resolution deadlines (SLAs), shown as live countdowns.
- Automatic assignment: fewest open tickets, round robin, or by agent specialty. Agents who are clocked in go first.
- Overdue tickets are escalated automatically: priority goes up, the assignee and admins are emailed.
- Resolved tickets close themselves after a few quiet days. A keyword rule guesses the category and flags urgent wording.

**Getting tickets in**
- Email to ticket: a support Gmail inbox is polled, replies stay in the same thread.
- A one-line website widget and a public REST API (`pk_` keys for forms, `sk_` keys for servers), plus signed outgoing webhooks.
- A hosted contact form and customer accounts with their own ticket portal.

**Analytics**
- Dashboard: open, overdue, SLA rate, first-response and resolution time, volume over time, ratings.
- Per-agent performance: resolved tickets, first reply time, resolution time, hands-on time, deadlines met, reopen rate, **hours worked** (clock in/out), tickets per hour, and **good vs bad customer reviews**, rolled into a 0-100 efficiency score.

## Stack

| Layer | Choice |
|---|---|
| Frontend | React 19, Vite, React Router, Recharts, hand-written CSS (light and dark mode) |
| API | Node 22, Express 5, Zod validation, JWT auth, bcrypt |
| Database | PostgreSQL (Neon), plain SQL migrations, full-text search |
| Jobs | pg-boss (a queue that lives in Postgres, so no Redis) |
| Realtime | Socket.IO |
| Email | Nodemailer (send), ImapFlow + mailparser (receive) |
| Hosting | Cloudflare Pages (frontend), Render (API), Neon (database), all free tiers |

## How the pieces fit

```mermaid
flowchart LR
  C[Customer] -->|web / widget / API| API
  C -->|email| Gmail[(Support inbox)]
  Gmail -->|IMAP poll job| API
  A[Agent / Admin] --> React[React app]
  React -->|REST + WebSocket| API[Express API]
  API --> PG[(PostgreSQL)]
  API --> Q[pg-boss queue in Postgres]
  Q -->|emails, webhooks, SLA escalation, auto-close| API
  API -->|SMTP| Gmail
```

More detail on how each part works is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Run it locally

You need Node 20.12 or newer and a Postgres database (a free Neon project works). The full walkthrough, including Gmail and deployment, is in [docs/SETUP.md](docs/SETUP.md). The short version:

```bash
npm run install:all
cp server/.env.example server/.env     # then fill in DATABASE_URL and JWT_SECRET
npm run seed                           # creates a demo company with 140 tickets
npm run dev:server                     # terminal 1  (http://localhost:4000)
npm run dev:client                     # terminal 2  (http://localhost:5173)
```

Open http://localhost:5173 and use the demo buttons on the login page. All demo passwords are `demo1234`.

| Role | Email | Sees |
|---|---|---|
| Admin | dana@northwind.test | everything, including settings, team, and audit log |
| Agent | marcus@northwind.test | tickets and their own performance |
| Customer | priya@example.test | their own tickets only |

## Using the API

```bash
curl -X POST http://localhost:4000/api/v1/tickets \
  -H "Content-Type: application/json" \
  -H "X-API-Key: pk_live_..." \
  -d '{"name":"Jane Doe","email":"jane@example.com","subject":"Order never arrived","message":"Ordered last week, nothing yet."}'
```

Or drop the widget into any page (key from Settings, "Website and API"):

```html
<script src="http://localhost:4000/widget.js" data-key="pk_live_..."></script>
```

| Method and path | Key | Purpose |
|---|---|---|
| `POST /api/v1/tickets` | publishable or secret | Create a ticket |
| `GET /api/v1/tickets` | secret | List tickets (`status`, `email`, `page`, `limit`) |
| `GET /api/v1/tickets/:number` | secret | One ticket with its public replies |
| `POST /api/v1/tickets/:number/comments` | secret | Add a customer reply |

Webhooks (`ticket.created`, `ticket.updated`, `ticket.resolved`, `comment.created`) are signed with HMAC-SHA256 over `timestamp.body`.

## How the efficiency score works

It is a weighted average of four things, so one lucky metric can't carry it: customer rating 40%, tickets resolved within their deadline 30%, speed of the first reply 20%, and tickets that stayed solved (not reopened) 10%. If a person has no ratings yet, the remaining weights are rescaled. "Hands-on time" is rebuilt from the audit log: the minutes a ticket spent in the *In progress* status.

## Project layout

```
server/
  migrations/        SQL schema
  src/routes/        HTTP endpoints, one file per area
  src/services/      business rules: tickets, analytics, ratings, intake
  src/jobs.js        scheduled work (SLA escalation, auto-close, email polling)
  src/inbound.js     email-to-ticket
  src/seed.js        demo data
  public/widget.js   the embeddable widget
  test/              API tests (16)
client/
  src/pages/         one file per screen
  src/components/    app shell, new-ticket form
  test/              screen render tests (13)
docs/                setup, testing and debugging, how it works
```

## Decisions and tradeoffs

- **pg-boss instead of Redis.** The queue is just more Postgres tables. One less service to host and pay for, and jobs survive restarts. The tradeoff is lower throughput than Redis, which doesn't matter at this scale.
- **Attachments are stored in Postgres.** It keeps the free tier simple (no object storage account), with a 5 MB limit per file. The next step would be S3 or R2 with signed URLs.
- **JWT in localStorage.** Simple and works across the Cloudflare/Render domains. The tradeoff is exposure to XSS, which is why the API sets security headers and all user content is rendered as text, never HTML. httpOnly cookies are the upgrade path.
- **Analytics from the audit log.** Instead of storing counters that can drift, durations are computed from the event history. It is a little heavier to query but always consistent with what the ticket page shows.
- **Plain SQL, no ORM.** Queries are explicit and the migrations are readable.
- **Customers see less than staff.** The API strips SLA data, agent surnames and internal notes for customers at the serializer level, so a UI bug can't leak them.

## Known limitations

- Incoming email trusts the From address (no DKIM/SPF check), so a spoofed sender could add a reply to a customer's ticket if it knew the ticket's thread id.
- Customers can't be invited from the admin UI; they sign up, or are created by email, the widget, or the API.
- SLA timers don't pause while a ticket is waiting on the customer.
- Staff can't reply by email, only through the app.
- Render's free plan blocks SMTP, so hosted email goes through Brevo's API (locally it uses Gmail SMTP). The free plan also sleeps after 15 minutes idle, which also pauses background jobs. A free uptime monitor pinging `/api/health` every 5 minutes keeps it awake.
- The Gmail connection is polled once a minute rather than pushed.

## Tests

```bash
npm test                                      # API: auth, roles, tenant isolation, SLA rules, email intake, API keys, realtime
cd client && VITE_API_URL=http://localhost:4000 npm test   # renders every screen against a running, seeded API
```
