# Testing and debugging

## Automated tests

```bash
npm test                                   # 16 API tests (needs DATABASE_URL; uses a throwaway org each run)
```
```bash
# Terminal 1: npm run seed && npm run dev:server
# Terminal 2:
cd client && VITE_API_URL=http://localhost:4000 npm test    # 13 screen tests
```
Run the API tests against a scratch database, not one you care about. They create organizations and tickets.

## Manual test tour (about 30 minutes)

Keep the **server terminal visible**. Emails, escalations, and errors show up there. In development, every email is printed as `[email:dev]` with its links, so you can click through flows without Gmail.

### 1. Roles and permissions
1. Log in as `dana@northwind.test` (admin). You see Dashboard, Tickets, Performance, Team, Audit log, Settings.
2. Log out, log in as `marcus@northwind.test` (agent). Team, Audit log and Settings are gone. Type `/team` in the address bar: you get redirected.
3. Log in as `priya@example.test` (customer). Only "My tickets" and "Account".
4. Prove the server enforces it, not just the UI. With Marcus's token (browser dev tools, Application, Local Storage, `sd_token`):
   `curl -H "Authorization: Bearer TOKEN" http://localhost:4000/api/audit` should return `403`.

### 2. Tickets, live updates, and attachments
1. Open two browser windows: admin in one, customer (Priya) in a private window.
2. As Priya, click **New ticket**, write "I was charged twice, please help", attach a small file, create it.
3. In the admin window the ticket appears **without refreshing**, and a toast pops up. Open it: category is "Billing" and priority "High" (detected from the wording), and it is already assigned (auto-assignment).
4. Click the attachment to download it.

### 3. Replies, internal notes, and the audit trail
1. As admin, switch to **Internal note** and add one. In Priya's window it does not appear. Then send a normal reply: it appears for Priya live.
2. Look at the **History** panel on the ticket and at **Audit log** in the sidebar. Every action is listed with who and when.
3. Change status, priority, and assignee from the side panel. Each change shows up in History.

### 4. Auto-assignment
1. Settings, Automation. Try "Take turns" and "By specialty". Team page: set specialties for agents.
2. Clock in as one agent (sidebar, "In") and create several tickets as a customer. A clocked-in agent is preferred. Check who each ticket went to.

### 5. SLA and escalation
Deadlines are counted in hours, so force one into the past with SQL (replace `NNN` with the ticket's id from the URL):
```sql
update tickets set resolution_due_at = now() - interval '1 hour' where id = NNN;
```
Within a minute the escalation job runs: the priority goes up one level, an "escalated" entry appears in History, the server log prints the escalation email, and a toast appears for staff.

Auto-close (runs every 15 minutes):
```sql
update tickets set status = 'resolved', resolved_at = now() - interval '4 days' where id = NNN;
```

### 6. Ratings and the performance page
1. Resolve a ticket as an agent. The server log prints an email containing a link like `http://localhost:5173/rate/abc123`.
2. Open that link in a private window (no login needed), give 1 or 5 stars, submit. Open it again: it says already rated.
3. Performance page: the agent's good/bad review counts and score change.
4. Clock in, wait a few minutes, clock out. "Hours worked" and "resolved per hour" respond on the Performance page.

### 7. Website widget and public API
1. Settings, **Website and API**: copy the publishable key.
2. Open `http://localhost:4000/widget-demo.html?key=pk_live_...`. Use the button, send a message. The ticket shows source "API" and the page it came from under "Context from the website".
3. Run the curl example from the same settings page. Then try it with a wrong key (expect `401`) and, after setting "Allowed websites" on the key, from a different origin (expect `403`).
4. Create a **secret** key and run `GET /api/v1/tickets` with it. Do the same with the publishable key: `403`.

### 8. Webhooks
1. Go to webhook.site and copy your unique URL.
2. Settings, Webhooks: add it, press **Test**. A request with an `X-SupportDesk-Signature` header appears on webhook.site.
3. Create or resolve a ticket: matching events arrive.

### 9. Password flows
1. Login page, "Forgot your password". The server log prints the reset link. Open it and set a new password.
2. Team page: invite someone. The invite link is printed in the log.

### 10. Email to ticket (needs the Gmail setup)
1. `npm --prefix server run check:email` shows `OK` on both lines.
2. Email the support address. A ticket appears within about a minute with source "Email".
3. Reply to the notification you receive. The reply lands on the same ticket (not a new one).
4. Send from the same sender an out-of-office style auto-reply: it should be ignored.

## Debugging guide

**Where to look first**
- The terminal running `dev:server` (every error is logged with its route).
- The browser's Network tab: the failing request, its status, and the JSON `error` message.
- The browser console.

**Handy SQL** (`psql "$DATABASE_URL"` or the Neon SQL editor)
```sql
select id, number, status, priority, assignee_id, resolution_due_at from tickets order by id desc limit 10;
select type, from_value, to_value, created_at from ticket_events where ticket_id = NNN order by id;
select name, state, count(*) from pgboss.job group by 1, 2;     -- queued / failed background jobs
select * from pgboss.schedule;                                  -- should list 4 schedules
```

| Symptom | Likely cause and fix |
|---|---|
| Server exits with "DATABASE_URL is not set" | `server/.env` missing or in the wrong folder. It must be `server/.env`. |
| `password authentication failed` or SSL errors | Wrong or old Neon password (you reset it?) Copy a fresh string. Keep `?sslmode=require`. |
| Login screen: "Can't reach the server" | API is not running, or on a different port. In production, `VITE_API_URL` is wrong or missing and the frontend needs a rebuild. |
| Everything returns 401 after a while | Token expired (7 days) or `JWT_SECRET` changed. Log in again. |
| CORS error in the console (production) | `CLIENT_URL` on Render must equal the Cloudflare address exactly, with `https://` and no trailing slash. |
| New tickets don't appear live | The WebSocket is blocked or the server restarted. Refresh. Check Network, WS filter, for `socket.io`. |
| No emails arrive | Dev mode prints them in the server log. For real mail run `npm --prefix server run check:email`. |
| Emails work locally but not on Render | Render's free plan blocks SMTP. Set `BREVO_API_KEY` and `MAIL_FROM` (setup guide, "Email on Render"). |
| Email-to-ticket does nothing | IMAP not enabled in Gmail, or the message was already read (only unread mail is processed), or it was an auto-reply. The Settings, "Email and links" tab shows the last poll time and error. |
| Jobs never run on Render | The free instance is asleep. Add the uptime monitor from the setup guide. |
| Seeded tickets look escalated | Correct. The first time the server runs, the escalation job processes seeded tickets that are past their deadlines. |
| Port 4000 or 5173 in use | Another copy is running. Stop it, or set `PORT` in `server/.env`. |
| `npm run seed` fails halfway | Run it again. It replaces the demo company in a single transaction. |

**Reset everything:** drop and recreate the Neon database (or branch), then `npm run seed`. Migrations run automatically.
