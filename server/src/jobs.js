import PgBoss from 'pg-boss';
import { config, inboundEnabled } from './config.js';
import { pool, query } from './db.js';
import { sendNow, mail } from './email.js';
import { deliverWebhook } from './webhooks.js';
import { pollInbox } from './inbound.js';
import { ACTIVE, PRIORITIES, autoAssign, getOrg, getTicketRow, logEvent, staffTicket, updateTicket } from './services/tickets.js';
import { emitStaff } from './realtime.js';

let boss = null;
export const getBoss = () => boss;

const QUEUES = ['send-email', 'webhook-delivery', 'sla-escalation', 'auto-close', 'email-poll', 'session-cleanup'];

// pg-boss keeps its queue in Postgres (its own `pgboss` schema), so there is no Redis to host.
export async function startJobs() {
  boss = new PgBoss({ connectionString: config.directDatabaseUrl, schema: 'pgboss', max: 4 });
  boss.on('error', (err) => console.error('[jobs]', err.message));
  await boss.start();
  for (const name of QUEUES) await boss.createQueue(name);

  // Handlers receive a batch (array) of jobs; if one throws, pg-boss retries it with backoff.
  const each = (fn) => async (jobs) => { for (const job of [].concat(jobs)) await fn(job.data || {}); };

  await boss.work('send-email', each((data) => sendNow(data)));
  await boss.work('webhook-delivery', each((data) => deliverWebhook(data)));
  await boss.work('sla-escalation', each(() => runEscalations()));
  await boss.work('auto-close', each(() => runAutoClose()));
  await boss.work('email-poll', each(() => (inboundEnabled() ? pollInbox() : null)));
  await boss.work('session-cleanup', each(() => cleanupSessions()));

  await boss.schedule('sla-escalation', '* * * * *');
  await boss.schedule('auto-close', '*/15 * * * *');
  await boss.schedule('email-poll', '* * * * *');
  await boss.schedule('session-cleanup', '5 * * * *');
  console.log('[jobs] started');
  return boss;
}

export async function stopJobs() {
  if (boss) await boss.stop({ graceful: true, timeout: 5000 });
}

// Tickets past their resolution deadline (or never answered by their first-response deadline) get one escalation:
// priority goes up a level, an unassigned ticket is auto-assigned, and admins plus the assignee are notified.
export async function runEscalations() {
  const { rows } = await query(
    `select t.id, t.org_id, t.priority, t.assignee_id,
            (t.resolution_due_at < now()) as resolution_breached
     from tickets t join organizations o on o.id = t.org_id
     where t.status = any($1) and t.escalation_level = 0
       and coalesce((o.settings->>'escalation')::boolean, true)
       and (t.resolution_due_at < now() or (t.first_response_at is null and t.first_response_due_at < now()))
     limit 50`,
    [ACTIVE],
  );
  for (const row of rows) {
    try {
      // Claim the ticket atomically so two overlapping runs can never escalate it twice.
      const claimed = await query('update tickets set escalation_level = 1 where id = $1 and escalation_level = 0', [row.id]);
      if (!claimed.rowCount) continue;
      const org = await getOrg(row.org_id);
      const next = PRIORITIES[Math.min(PRIORITIES.indexOf(row.priority) + 1, PRIORITIES.length - 1)];
      const reason = row.resolution_breached ? 'The resolution deadline passed' : 'Nobody replied before the first-response deadline';
      let ticket = await updateTicket({ ticketId: row.id, org, actor: null, changes: { priority: next, escalation_level: 1 } });
      await logEvent(pool, { ticketId: row.id, orgId: row.org_id, type: 'escalated', from: row.priority, to: next, meta: { reason } });
      if (!ticket.assignee_id) ticket = (await autoAssign(row.id, org)) || ticket;
      const { rows: people } = await query(
        `select email, name from users where org_id = $1 and is_active and (role = 'admin' or id = $2)`,
        [row.org_id, ticket.assignee_id],
      );
      await mail.escalated(ticket, people, reason);
      emitStaff(row.org_id, 'ticket:escalated', { id: ticket.id, number: ticket.number, subject: ticket.subject });
    } catch (err) {
      console.error('[escalation]', row.id, err.message);
    }
  }
  return rows.length;
}

// Resolved tickets with no customer reply for N days (org setting) move to closed.
export async function runAutoClose() {
  const { rows } = await query(
    `select t.id, t.org_id from tickets t join organizations o on o.id = t.org_id
     where t.status = 'resolved'
       and coalesce((o.settings->>'auto_close_days')::int, 3) > 0
       and t.resolved_at < now() - make_interval(days => coalesce((o.settings->>'auto_close_days')::int, 3))
     limit 100`,
  );
  for (const row of rows) {
    const org = await getOrg(row.org_id);
    await updateTicket({ ticketId: row.id, org, actor: null, changes: { status: 'closed' } });
    await logEvent(pool, { ticketId: row.id, orgId: row.org_id, type: 'auto_closed' });
  }
  return rows.length;
}

// If someone forgets to clock out, do not count more than 12 hours.
export async function cleanupSessions() {
  await query(
    `update work_sessions set ended_at = started_at + interval '12 hours'
     where ended_at is null and started_at < now() - interval '12 hours'`,
  );
}
