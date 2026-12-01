import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool, query } from '../db.js';
import { authenticate, isStaff, staffOnly } from '../auth.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import {
  ACTIVE, CATEGORIES, PRIORITIES, STATUSES, TICKET_COLS, TICKET_FROM,
  addComment, createTicket, customerTicket, findOrCreateCustomer, getOrg, getTicketRow, staffTicket, updateTicket,
} from '../services/tickets.js';
import { getRating, saveRating } from '../services/ratings.js';

const router = Router();
router.use(authenticate);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 5 } });
const toFiles = (req) => (req.files || []).map((f) => ({ filename: Buffer.from(f.originalname, 'latin1').toString('utf8'), mime: f.mimetype, buffer: f.buffer }));
// Multipart forms send empty strings for blank fields; treat them as "not provided".
const cleanBody = (body = {}) => Object.fromEntries(Object.entries(body).filter(([, v]) => v !== ''));
const csv = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
const view = (user, t) => (isStaff(user) ? staffTicket(t) : customerTicket(t));

const SORTS = {
  created_at: 't.created_at', updated_at: 't.updated_at', number: 't.number', status: 't.status',
  priority: `array_position(array['low','normal','high','urgent'], t.priority)`,
  due: 't.resolution_due_at',
};

router.get('/', async (req, res) => {
  const { user } = req;
  const params = [user.org_id];
  const where = ['t.org_id = $1'];
  const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };

  if (!isStaff(user)) add('t.requester_id = ?', user.id);
  const statuses = csv(req.query.status).filter((s) => STATUSES.includes(s));
  if (statuses.length) add('t.status = any(?)', statuses);
  const priorities = csv(req.query.priority).filter((p) => PRIORITIES.includes(p));
  if (priorities.length) add('t.priority = any(?)', priorities);
  if (CATEGORIES.includes(req.query.category)) add('t.category = ?', req.query.category);
  if (['web', 'email', 'api'].includes(req.query.source)) add('t.source = ?', req.query.source);
  if (isStaff(user)) {
    if (req.query.assignee === 'me') add('t.assignee_id = ?', user.id);
    else if (req.query.assignee === 'unassigned') where.push('t.assignee_id is null');
    else if (/^\d+$/.test(req.query.assignee || '')) add('t.assignee_id = ?', Number(req.query.assignee));
    if (req.query.overdue === '1') { params.push(ACTIVE); where.push(`t.status = any($${params.length}) and t.resolution_due_at < now()`); }

    // Filters the dashboard links to, so a number on the dashboard and the list behind it always agree.
    const within = (key) => { const n = Number(req.query[key]); return Number.isInteger(n) && n > 0 && n <= 365 ? n : null; };
    const dayOf = (key) => (/^\d{4}-\d{2}-\d{2}$/.test(req.query[key] || '') ? req.query[key] : null);
    const ago = (days) => new Date(Date.now() - days * 86400000);
    if (within('createdWithin')) add('t.created_at >= ?', ago(within('createdWithin')));
    if (within('resolvedWithin')) add('t.resolved_at >= ?', ago(within('resolvedWithin')));
    if (dayOf('createdOn')) add('t.created_at::date = ?::date', dayOf('createdOn'));
    if (dayOf('resolvedOn')) add('t.resolved_at::date = ?::date', dayOf('resolvedOn'));
    if (req.query.sla === 'met') where.push('t.resolved_at is not null and t.resolved_at <= t.resolution_due_at');
    if (req.query.sla === 'missed') where.push('t.resolved_at is not null and t.resolved_at > t.resolution_due_at');
    const scoreSql = { good: 'c.score >= 4', ok: 'c.score = 3', bad: 'c.score <= 2' }[req.query.rating];
    if (scoreSql) {
      let since = '';
      if (within('ratedWithin')) { params.push(ago(within('ratedWithin'))); since = ` and c.created_at >= $${params.length}`; }
      where.push(`exists (select 1 from csat_ratings c where c.ticket_id = t.id and ${scoreSql}${since})`);
    }
  }
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q) {
    const num = q.match(/^#?(\d{1,9})$/);
    if (num) add('t.number = ?', Number(num[1]));
    else {
      params.push(q);
      const text = `$${params.length}`;
      params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
      const like = `$${params.length}`;
      where.push(`(t.search @@ plainto_tsquery('english', ${text}) or t.subject ilike ${like} or r.name ilike ${like} or r.email ilike ${like})`);
    }
  }

  const sortKey = SORTS[req.query.sort] ? req.query.sort : 'updated_at';
  const dir = req.query.dir === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.min(50, Math.max(5, Number(req.query.pageSize) || 20));

  const whereSql = where.join(' and ');
  const total = await query(`select count(*) as n ${TICKET_FROM} where ${whereSql}`, params);
  const { rows } = await query(
    `select ${TICKET_COLS} ${TICKET_FROM} where ${whereSql}
     order by ${SORTS[sortKey]} ${dir} nulls last, t.id desc limit ${size} offset ${(page - 1) * size}`,
    params,
  );
  res.json({ tickets: rows.map((t) => view(user, t)), total: total.rows[0].n, page, pageSize: size });
});

router.post('/', upload.array('files', 5), async (req, res) => {
  const { user } = req;
  const body = z.object({
    subject: z.string().trim().min(3, 'needs at least 3 characters').max(200),
    description: z.string().trim().min(3, 'needs at least 3 characters').max(10000),
    priority: z.enum(PRIORITIES).optional(),
    category: z.enum(CATEGORIES).optional(),
    requesterEmail: z.string().trim().toLowerCase().email().optional(),
    requesterName: z.string().trim().max(80).optional(),
  }).parse(cleanBody(req.body));

  const org = await getOrg(user.org_id);
  let requester = user;
  if (isStaff(user)) {
    if (!body.requesterEmail) throw badRequest("Add the customer's email so we know who this ticket is for.");
    requester = await findOrCreateCustomer({ orgId: org.id, email: body.requesterEmail, name: body.requesterName });
  }
  const ticket = await createTicket({
    org, requester, subject: body.subject, description: body.description, files: toFiles(req),
    category: body.category, priority: isStaff(user) ? body.priority : undefined, actor: user,
  });
  res.status(201).json({ ticket: view(user, ticket) });
});

router.get('/:id', async (req, res) => {
  const { user } = req;
  const staff = isStaff(user);
  const id = Number(req.params.id);
  const ticket = await getTicketRow(pool, id, user.org_id);
  if (!ticket || (!staff && ticket.requester_id !== user.id)) throw notFound('We could not find that ticket.');

  const comments = (await query(
    `select c.id, c.author_id, c.body, c.is_internal, c.via, c.created_at, u.name as author_name, u.role as author_role
     from comments c left join users u on u.id = c.author_id
     where c.ticket_id = $1 ${staff ? '' : 'and not c.is_internal'} order by c.created_at, c.id`, [id])).rows;
  const visible = new Set(comments.map((c) => c.id));
  const attachments = (await query(
    'select id, comment_id, filename, mime_type, size, created_at from attachments where ticket_id = $1 order by id', [id])).rows
    .filter((a) => a.comment_id === null || visible.has(a.comment_id));

  const payload = { ticket: view(user, ticket), comments, attachments, rating: await getRating(id) };
  if (staff) {
    payload.events = (await query(
      `select e.id, e.type, e.from_value, e.to_value, e.meta, e.created_at, u.name as actor_name,
              fu.name as from_name, tu.name as to_name
       from ticket_events e
       left join users u on u.id = e.actor_id
       left join users fu on e.type in ('assigned','auto_assigned','unassigned') and fu.id::text = e.from_value
       left join users tu on e.type in ('assigned','auto_assigned','unassigned') and tu.id::text = e.to_value
       where e.ticket_id = $1 order by e.created_at, e.id`, [id])).rows;
    payload.requester = (await query(
      `select u.id, u.name, u.email, u.created_at,
         (select count(*) from tickets where requester_id = u.id) as total_tickets,
         (select count(*) from tickets where requester_id = u.id and status = any($2)) as open_tickets
       from users u where u.id = $1`, [ticket.requester_id, ACTIVE])).rows[0];
  }
  res.json(payload);
});

router.patch('/:id', staffOnly, async (req, res) => {
  const changes = z.object({
    status: z.enum(STATUSES).optional(),
    priority: z.enum(PRIORITIES).optional(),
    category: z.enum(CATEGORIES).optional(),
    assignee_id: z.number().int().nullable().optional(),
  }).parse(req.body);
  const org = await getOrg(req.user.org_id);
  const ticket = await updateTicket({ ticketId: Number(req.params.id), org, actor: req.user, changes });
  res.json({ ticket: staffTicket(ticket) });
});

router.post('/:id/comments', upload.array('files', 5), async (req, res) => {
  const body = z.object({
    body: z.string().trim().min(1, 'cannot be empty').max(10000),
    isInternal: z.enum(['true', 'false']).optional(),
  }).parse(cleanBody(req.body));
  const org = await getOrg(req.user.org_id);
  const result = await addComment({
    org, ticketId: Number(req.params.id), author: req.user, body: body.body,
    isInternal: body.isInternal === 'true', files: toFiles(req),
  });
  res.status(201).json(result);
});

router.post('/:id/rating', async (req, res) => {
  if (isStaff(req.user)) throw forbidden('Only customers can rate their own tickets.');
  const body = z.object({ score: z.number().int().min(1).max(5), comment: z.string().max(1000).optional() }).parse(req.body);
  const ticket = await getTicketRow(pool, Number(req.params.id), req.user.org_id);
  if (!ticket || ticket.requester_id !== req.user.id) throw notFound('We could not find that ticket.');
  await saveRating({ ticketId: ticket.id, score: body.score, comment: body.comment, actorId: req.user.id });
  res.status(201).json({ ok: true });
});

export default router;

// ---- attachments are served through their own authenticated route ----
export const attachmentsRouter = Router();
attachmentsRouter.use(authenticate);
attachmentsRouter.get('/:id', async (req, res) => {
  const { rows } = await query(
    `select a.filename, a.mime_type, a.data, t.requester_id, t.org_id, coalesce(c.is_internal, false) as is_internal
     from attachments a join tickets t on t.id = a.ticket_id left join comments c on c.id = a.comment_id where a.id = $1`,
    [Number(req.params.id)],
  );
  const a = rows[0];
  if (!a || a.org_id !== req.user.org_id) throw notFound();
  if (!isStaff(req.user) && (a.requester_id !== req.user.id || a.is_internal)) throw notFound();
  res.set({
    'Content-Type': a.mime_type,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
    'Cache-Control': 'private, max-age=300',
  });
  res.send(a.data);
});
