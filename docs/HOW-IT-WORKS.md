# How it works

A guided tour of the code, written so you can explain it. Start with a ticket's life and follow it through the files.

## A ticket's life

1. **Creation** (`server/src/services/tickets.js`, `createTicket`)
   In one database transaction: bump the organization's ticket counter (so numbers are #1, #2, ... per organization), insert the ticket with its deadlines, write the `created` audit event, store attachments. Afterwards, outside the transaction: auto-assign, broadcast over WebSocket, queue the webhook and the confirmation email. Side effects happen *after* commit so a failed email never rolls back a ticket.
2. **Classification** (`rules.js`)
   A few regexes pick a category (billing, technical, ...) and bump the priority if the text says "outage", "double charged", etc. It only applies when the person didn't choose.
3. **Deadlines**
   Settings hold minutes per priority for first reply and resolution. They are stored on the ticket as timestamps (`first_response_due_at`, `resolution_due_at`) so queries like "what is overdue?" are an indexed comparison, not a calculation.
4. **Assignment** (`pickAssignee`)
   Loads active agents with their open ticket count, whether they have an open `work_sessions` row (clocked in), and when they last received a ticket. Clocked-in agents are preferred, then the strategy picks: fewest open tickets, oldest last-assignment (round robin), or specialty match first.
5. **Conversation** (`addComment`)
   Also one transaction. The same function handles the status side effects: an agent's first public reply sets `first_response_at` and moves *Open* to *In progress*; a customer reply reopens a resolved ticket and increments `reopen_count`.
6. **Escalation** (`jobs.js`, `runEscalations`)
   A scheduled job runs every minute, finds active tickets past a deadline that have not been escalated, raises priority one level, records an `escalated` event, assigns if nobody owns it, and emails the assignee and admins. Each ticket is claimed with a single atomic `UPDATE ... WHERE escalation_level = 0` first, so it can only ever escalate once, even if two runs overlap.
7. **Resolution and rating**
   Resolving emails the customer a link with a random token (`/rate/<token>`). The token is the credential, so no login is needed. One rating per ticket is enforced by a unique constraint, and it is credited to whoever was assigned at that moment.
8. **Auto-close**
   A job closes tickets that stayed resolved for N days.

## Why the audit log matters

`ticket_events` is append-only. It powers the History panel, the Audit log page, and the analytics. For example, **hands-on time** is computed by walking each ticket's `status_changed` events in order, using the SQL window function `lead()` to find when each *In progress* stretch ended (see `agentStats` in `services/analytics.js`). Nothing is stored twice, so the numbers can't drift from the history.

## Security model

- **Authentication**: bcrypt password hashes, JWTs that expire in 7 days. On every request the user is re-read from the database, so deactivating an account takes effect immediately.
- **Authorization** is checked on the server in three layers: role middleware (`requireRole`), tenant scoping (every query includes `org_id`), and ownership checks (customers can only touch their own tickets). The React app mirrors this to hide links, but it is never the only guard.
- **Customers see a reduced view.** `customerTicket()` returns an allow-list of fields; internal notes are filtered in SQL; attachments on internal notes are not downloadable by customers.
- **Input**: Zod validates every body. SQL is parameterised; the few dynamic fragments (sort column, status list) come from fixed allow-lists.
- **Public API keys**: only a SHA-256 hash of secret keys is stored (they are shown once). Publishable keys can only create tickets, can be limited to specific origins, are rate limited, and a hidden honeypot field catches simple bots. Anonymous callers can't create *urgent* tickets.
- **Password reset links** are JWTs signed with the server secret *plus the current password hash*, so they expire after one use.
- **Webhooks** are HMAC signed with a timestamp, and URLs pointing at private networks are rejected in production.

## Real time

Socket.IO authenticates with the same JWT. Staff join a room per organization; customers get a private room per user. The server emits the same event to both rooms but with different payloads (customers get the reduced ticket shape), and internal notes are never sent to the customer room.

## Email

- **Out**: queued in pg-boss with retries and exponential backoff. Notification emails carry `References` headers and a `[#123]` subject tag.
- **In** (`inbound.js`): an IMAP poll job reads unread mail. A message is matched to a ticket by its `In-Reply-To` / `References` headers, then by `[#123]` in the subject. Quoted text is stripped. Duplicates are ignored by Message-ID, automated mail (`Auto-Submitted`, `Precedence: bulk`, no-reply senders) is skipped. The organization is chosen by the `+tag` in the address, e.g. `support+northwind@gmail.com`.

## Likely interview questions

**Why Postgres for the job queue?** One less moving part, transactional with the rest of the data, plenty for this volume. I'd move to Redis/BullMQ or a managed queue if throughput became an issue.

**How do you stop one company seeing another's tickets?** Every table has `org_id`, every query filters by the authenticated user's org, and there's a test that registers a second organization and tries to read and modify the first one's ticket.

**What happens if the escalation job runs twice at once?** The job first claims each ticket with an atomic `UPDATE ... WHERE escalation_level = 0`. Whichever run gets the row count of 1 proceeds; the other skips it. pg-boss also only hands a scheduled job to one worker.

**Where could this fail at scale?** Analytics queries scan tickets per organization (indexed, but they'd want pre-aggregation or materialized views at large volume). Attachments in Postgres would move to object storage. The IMAP poll would become push (a mail provider webhook).

**What would you do next?** SLA pause while waiting on the customer, business-hours calendars, agent email replies, httpOnly cookie sessions, a customer-invite flow, and end-to-end browser tests.
