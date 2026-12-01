import crypto from 'node:crypto';
import { pool, query, tx } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { classify } from '../rules.js';
import { emitStaff, emitUser } from '../realtime.js';
import { mail } from '../email.js';
import { fireWebhook } from '../webhooks.js';

export const STATUSES = ['open', 'in_progress', 'pending', 'resolved', 'closed'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const CATEGORIES = ['general', 'billing', 'technical', 'account', 'feature_request'];
export const ACTIVE = ['open', 'in_progress', 'pending'];

// Minutes allowed for the first reply and for the full resolution, by priority.
export const DEFAULT_SETTINGS = {
  sla: {
    urgent: { first_response: 60, resolution: 240 },
    high: { first_response: 240, resolution: 1440 },
    normal: { first_response: 480, resolution: 4320 },
    low: { first_response: 1440, resolution: 10080 },
  },
  assignment: 'least_loaded', // manual | round_robin | least_loaded | category
  auto_close_days: 3,
  escalation: true,
};

export function orgSettings(org) {
  const s = org.settings || {};
  const sla = {};
  for (const p of PRIORITIES) sla[p] = { ...DEFAULT_SETTINGS.sla[p], ...(s.sla?.[p] || {}) };
  return { ...DEFAULT_SETTINGS, ...s, sla };
}

export async function getOrg(orgId) {
  const { rows } = await query('select * from organizations where id = $1', [orgId]);
  return rows[0];
}

const TICKET_COLS = `t.id, t.org_id, t.number, t.subject, t.description, t.status, t.priority, t.category, t.source,
  t.requester_id, t.assignee_id, t.first_response_due_at, t.resolution_due_at, t.first_response_at, t.resolved_at,
  t.closed_at, t.escalation_level, t.reopen_count, t.rating_token, t.metadata, t.created_at, t.updated_at,
  r.name as requester_name, r.email as requester_email, a.name as assignee_name`;

export const TICKET_FROM = `from tickets t join users r on r.id = t.requester_id left join users a on a.id = t.assignee_id`;

export async function getTicketRow(db, id, orgId, lock = false) {
  const { rows } = await db.query(
    `select ${TICKET_COLS} ${TICKET_FROM} where t.id = $1 and t.org_id = $2 ${lock ? 'for update of t' : ''}`,
    [id, orgId],
  );
  return rows[0];
}
export { TICKET_COLS };

// What staff are allowed to see.
export function staffTicket(t) {
  const { rating_token, ...rest } = t;
  return rest;
}
// What customers are allowed to see: no SLA data, no internal fields.
export function customerTicket(t) {
  return {
    id: t.id, number: t.number, subject: t.subject, description: t.description, status: t.status,
    category: t.category, created_at: t.created_at, updated_at: t.updated_at, resolved_at: t.resolved_at,
    requester_name: t.requester_name, assignee_name: t.assignee_name ? t.assignee_name.split(' ')[0] : null,
  };
}

export async function logEvent(db, { ticketId, orgId, actorId = null, type, from = null, to = null, meta = {} }) {
  await db.query(
    'insert into ticket_events (ticket_id, org_id, actor_id, type, from_value, to_value, meta) values ($1,$2,$3,$4,$5,$6,$7)',
    [ticketId, orgId, actorId, type, from == null ? null : String(from), to == null ? null : String(to), meta],
  );
}

const safely = (promise) => Promise.resolve(promise).catch((err) => console.error('[notify]', err.message));
const getUser = async (id) => (await query('select id, name, email, role, password_hash from users where id = $1', [id])).rows[0];

async function insertAttachments(c, { ticketId, commentId = null, uploaderId, files }) {
  const saved = [];
  for (const f of files || []) {
    const filename = (f.filename || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180);
    const { rows } = await c.query(
      `insert into attachments (ticket_id, comment_id, uploader_id, filename, mime_type, size, data)
       values ($1,$2,$3,$4,$5,$6,$7) returning id, filename, mime_type, size`,
      [ticketId, commentId, uploaderId, filename, f.mime || 'application/octet-stream', f.buffer.length, f.buffer],
    );
    saved.push(rows[0]);
  }
  return saved;
}

function broadcastTicket(event, row) {
  emitStaff(row.org_id, event, staffTicket(row));
  emitUser(row.requester_id, event, customerTicket(row));
}

// ---------- assignment ----------

// Chooses an agent according to the org's strategy. Prefers agents who are clocked in.
export async function pickAssignee(db, orgId, settings, category) {
  if (settings.assignment === 'manual') return null;
  const { rows } = await db.query(
    `select u.id, u.categories,
       (select count(*) from tickets t where t.assignee_id = u.id and t.status in ('open','in_progress','pending')) as open_count,
       exists (select 1 from work_sessions w where w.user_id = u.id and w.ended_at is null) as on_shift,
       (select max(e.created_at) from ticket_events e
         where e.org_id = $1 and e.type in ('assigned','auto_assigned') and e.to_value = u.id::text) as last_assigned
     from users u where u.org_id = $1 and u.role = 'agent' and u.is_active`,
    [orgId],
  );
  if (!rows.length) return null;
  let candidates = rows;
  const onShift = rows.filter((r) => r.on_shift);
  if (onShift.length) candidates = onShift;
  if (settings.assignment === 'category') {
    const skilled = candidates.filter((r) => r.categories.includes(category));
    if (skilled.length) candidates = skilled;
  }
  const lastAssigned = (r) => (r.last_assigned ? new Date(r.last_assigned).getTime() : 0);
  if (settings.assignment === 'round_robin') candidates.sort((a, b) => lastAssigned(a) - lastAssigned(b));
  else candidates.sort((a, b) => a.open_count - b.open_count || lastAssigned(a) - lastAssigned(b));
  return candidates[0].id;
}

export async function autoAssign(ticketId, org) {
  const settings = orgSettings(org);
  const ticket = await getTicketRow(pool, ticketId, org.id);
  if (!ticket || ticket.assignee_id) return null;
  const agentId = await pickAssignee(pool, org.id, settings, ticket.category);
  if (!agentId) return null;
  return updateTicket({ ticketId, org, actor: null, changes: { assignee_id: agentId }, auto: { strategy: settings.assignment } });
}

// ---------- create ----------

export async function findOrCreateCustomer({ orgId, email, name }) {
  const clean = email.trim().toLowerCase();
  // Emails are unique per organization, so the same person can be a customer of several companies.
  const { rows } = await query('select * from users where org_id = $1 and lower(email) = $2', [orgId, clean]);
  const existing = rows[0];
  if (existing) {
    if (existing.role !== 'customer') throw badRequest('That email belongs to a team member. Please log in instead.');
    return existing;
  }
  const display = (name || clean.split('@')[0]).trim().slice(0, 80);
  const created = await query(
    `insert into users (org_id, email, name, role) values ($1,$2,$3,'customer') returning *`,
    [orgId, clean, display],
  );
  return created.rows[0];
}

export async function createTicket({ org, requester, subject, description, priority, category, source = 'web', emailMessageId = null, files = [], metadata = {}, actor = null }) {
  const settings = orgSettings(org);
  const guess = classify({ subject, description });
  const finalCategory = category && CATEGORIES.includes(category) && category !== 'general' ? category : guess.category;
  const finalPriority = PRIORITIES.includes(priority) ? priority : guess.priority || 'normal';
  const sla = settings.sla[finalPriority];

  const id = await tx(async (c) => {
    const counter = await c.query('update organizations set ticket_counter = ticket_counter + 1 where id = $1 returning ticket_counter', [org.id]);
    const { rows } = await c.query(
      `insert into tickets (org_id, number, subject, description, priority, category, source, requester_id,
                            first_response_due_at, resolution_due_at, rating_token, email_message_id, metadata)
       values ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(mins => $9::int), now() + make_interval(mins => $10::int), $11,$12,$13)
       returning id`,
      [org.id, counter.rows[0].ticket_counter, subject.trim().slice(0, 200), description.trim(), finalPriority, finalCategory, source,
        requester.id, sla.first_response, sla.resolution, crypto.randomBytes(18).toString('hex'), emailMessageId, metadata],
    );
    const ticketId = rows[0].id;
    await logEvent(c, { ticketId, orgId: org.id, actorId: actor?.id ?? requester.id, type: 'created', meta: { source, priority: finalPriority, category: finalCategory } });
    await insertAttachments(c, { ticketId, uploaderId: requester.id, files });
    return ticketId;
  });

  let ticket = await getTicketRow(pool, id, org.id);
  if (settings.assignment !== 'manual') {
    const assigned = await autoAssign(id, org).catch((err) => { console.error('[assign]', err.message); return null; });
    if (assigned) ticket = assigned;
  }

  broadcastTicket('ticket:created', ticket);
  await safely(fireWebhook(org.id, 'ticket.created', staffTicket(ticket)));
  await safely(mail.ticketCreated(ticket, requester, org));
  return ticket;
}

// ---------- update ----------

export async function updateTicket({ ticketId, org, actor, changes, auto = null }) {
  const settings = orgSettings(org);
  const { before, after } = await tx(async (c) => {
    const before = await getTicketRow(c, ticketId, org.id, true);
    if (!before) throw notFound('Ticket not found.');
    const patch = {};
    const events = [];

    if (changes.status && changes.status !== before.status) {
      if (!STATUSES.includes(changes.status)) throw badRequest('Unknown status.');
      patch.status = changes.status;
      events.push({ type: 'status_changed', from: before.status, to: changes.status });
      const wasDone = ['resolved', 'closed'].includes(before.status);
      if (changes.status === 'resolved' || changes.status === 'closed') {
        patch.resolved_at = before.resolved_at || new Date();
        if (changes.status === 'closed') patch.closed_at = new Date();
      } else if (wasDone) {
        patch.resolved_at = null;
        patch.closed_at = null;
        patch.reopen_count = before.reopen_count + 1;
        events.push({ type: 'reopened' });
      }
    }

    if (changes.priority && changes.priority !== before.priority) {
      if (!PRIORITIES.includes(changes.priority)) throw badRequest('Unknown priority.');
      patch.priority = changes.priority;
      events.push({ type: 'priority_changed', from: before.priority, to: changes.priority });
      // Deadlines are counted from when the ticket was created, using the new priority's SLA.
      const sla = settings.sla[changes.priority];
      const created = new Date(before.created_at).getTime();
      patch.first_response_due_at = new Date(created + sla.first_response * 60000);
      patch.resolution_due_at = new Date(created + sla.resolution * 60000);
    }

    if (changes.category && changes.category !== before.category) {
      if (!CATEGORIES.includes(changes.category)) throw badRequest('Unknown category.');
      patch.category = changes.category;
      events.push({ type: 'category_changed', from: before.category, to: changes.category });
    }

    if ('assignee_id' in changes && (changes.assignee_id ?? null) !== before.assignee_id) {
      const next = changes.assignee_id ?? null;
      if (next !== null) {
        const { rows } = await c.query(
          `select id from users where id = $1 and org_id = $2 and role in ('admin','agent') and is_active`, [next, org.id]);
        if (!rows.length) throw badRequest('That person cannot be assigned tickets.');
      }
      patch.assignee_id = next;
      events.push({
        type: next === null ? 'unassigned' : auto ? 'auto_assigned' : 'assigned',
        from: before.assignee_id, to: next, meta: auto ? { strategy: auto.strategy } : {},
      });
    }

    if (changes.escalation_level != null) patch.escalation_level = changes.escalation_level;

    if (!Object.keys(patch).length) return { before, after: before };
    patch.updated_at = new Date();

    const keys = Object.keys(patch);
    await c.query(
      `update tickets set ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} where id = $1 and org_id = $2`,
      [ticketId, org.id, ...keys.map((k) => patch[k])],
    );
    for (const e of events) await logEvent(c, { ticketId, orgId: org.id, actorId: actor?.id ?? null, ...e });
    return { before, after: await getTicketRow(c, ticketId, org.id) };
  });

  if (before === after) return after;

  broadcastTicket('ticket:updated', after);
  await safely(fireWebhook(org.id, 'ticket.updated', staffTicket(after)));

  if (after.status !== before.status && after.status === 'resolved') {
    await safely(fireWebhook(org.id, 'ticket.resolved', staffTicket(after)));
    const requester = await getUser(after.requester_id);
    await safely(mail.resolved(after, requester, org));
  }
  if (after.assignee_id && after.assignee_id !== before.assignee_id && after.assignee_id !== actor?.id) {
    const assignee = await getUser(after.assignee_id);
    await safely(mail.assigned(after, assignee, actor));
  }
  return after;
}

// ---------- comments ----------

export async function addComment({ org, ticketId, author, body, isInternal = false, via = 'web', emailMessageId = null, files = [] }) {
  const staff = author.role !== 'customer';
  const { comment, before, after, attachments } = await tx(async (c) => {
    const before = await getTicketRow(c, ticketId, org.id, true);
    if (!before) throw notFound('Ticket not found.');
    if (!staff && before.requester_id !== author.id) throw forbidden();
    const internal = staff && isInternal;

    const { rows } = await c.query(
      `insert into comments (ticket_id, author_id, body, is_internal, via, email_message_id)
       values ($1,$2,$3,$4,$5,$6) returning id, ticket_id, author_id, body, is_internal, via, created_at`,
      [ticketId, author.id, body.trim(), internal, via, emailMessageId],
    );
    const comment = rows[0];
    const attachments = await insertAttachments(c, { ticketId, commentId: comment.id, uploaderId: author.id, files });
    await logEvent(c, { ticketId, orgId: org.id, actorId: author.id, type: internal ? 'internal_note' : 'commented', meta: { via } });

    const patch = { updated_at: new Date() };
    const events = [];
    if (staff && !internal) {
      if (!before.first_response_at) patch.first_response_at = new Date();
      if (!before.assignee_id) {
        patch.assignee_id = author.id;
        events.push({ type: 'assigned', to: author.id });
      }
      if (before.status === 'open') {
        patch.status = 'in_progress';
        events.push({ type: 'status_changed', from: 'open', to: 'in_progress' });
      }
    }
    if (!staff) {
      const resume = before.assignee_id ? 'in_progress' : 'open';
      if (['resolved', 'closed'].includes(before.status)) {
        Object.assign(patch, { status: resume, resolved_at: null, closed_at: null, reopen_count: before.reopen_count + 1 });
        events.push({ type: 'reopened' }, { type: 'status_changed', from: before.status, to: resume });
      } else if (before.status === 'pending') {
        patch.status = resume;
        events.push({ type: 'status_changed', from: 'pending', to: resume });
      }
    }
    const keys = Object.keys(patch);
    await c.query(
      `update tickets set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`,
      [ticketId, ...keys.map((k) => patch[k])],
    );
    for (const e of events) await logEvent(c, { ticketId, orgId: org.id, actorId: author.id, ...e });
    return { comment, before, after: await getTicketRow(c, ticketId, org.id), attachments };
  });

  const payload = {
    ...comment, author_name: author.name, author_role: author.role,
    attachments,
  };
  emitStaff(org.id, 'comment:created', payload);
  if (!comment.is_internal) emitUser(after.requester_id, 'comment:created', payload);
  broadcastTicket('ticket:updated', after);

  if (!comment.is_internal) await safely(fireWebhook(org.id, 'comment.created', { ticket: staffTicket(after), comment: payload }));

  const requester = await getUser(after.requester_id);
  if (staff && !comment.is_internal) {
    await safely(mail.agentReplied(after, requester, comment, author, org));
  } else if (!staff) {
    const { rows } = await query(
      after.assignee_id
        ? 'select name, email from users where id = $1'
        : `select name, email from users where org_id = $1 and role = 'admin' and is_active`,
      [after.assignee_id || org.id],
    );
    for (const r of rows) await safely(mail.customerReplied(after, r, requester, comment));
  }
  return { comment: payload, ticket: after };
}
