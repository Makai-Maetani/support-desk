import { pool, tx } from '../db.js';
import { badRequest } from '../errors.js';
import { logEvent } from './tickets.js';
import { emitStaff } from '../realtime.js';

// One rating per ticket. The rating is credited to whoever the ticket was assigned to at that moment.
export async function saveRating({ ticketId, score, comment, actorId = null }) {
  const result = await tx(async (c) => {
    const { rows } = await c.query('select id, org_id, status, assignee_id, number from tickets where id = $1 for update', [ticketId]);
    const t = rows[0];
    if (!t) throw badRequest('Ticket not found.');
    if (!['resolved', 'closed'].includes(t.status)) throw badRequest('You can rate a ticket once it is resolved.');
    const exists = await c.query('select 1 from csat_ratings where ticket_id = $1', [ticketId]);
    if (exists.rows.length) throw badRequest('This ticket was already rated. Thank you!');
    await c.query(
      'insert into csat_ratings (ticket_id, org_id, agent_id, score, comment) values ($1,$2,$3,$4,$5)',
      [ticketId, t.org_id, t.assignee_id, score, comment?.trim() || null],
    );
    await logEvent(c, { ticketId, orgId: t.org_id, actorId, type: 'rated', to: score });
    return t;
  });
  emitStaff(result.org_id, 'rating:created', { ticketId, number: result.number, score });
  return result;
}

export async function getRating(ticketId) {
  const { rows } = await pool.query('select score, comment, created_at from csat_ratings where ticket_id = $1', [ticketId]);
  return rows[0] || null;
}
