import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { query } from '../db.js';
import { adminOnly, staffOnly, signResetToken } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { mail } from '../email.js';
import { CATEGORIES } from '../services/tickets.js';

const router = Router();

// Anyone on the team can see the team (needed for the "assign to" dropdown).
router.get('/', staffOnly, async (req, res) => {
  const { rows } = await query(
    `select u.id, u.name, u.email, u.role, u.is_active, u.categories, u.created_at,
       exists (select 1 from work_sessions w where w.user_id = u.id and w.ended_at is null) as online,
       (select count(*) from tickets t where t.assignee_id = u.id and t.status in ('open','in_progress','pending')) as open_tickets
     from users u where u.org_id = $1 and u.role in ('admin','agent') order by u.is_active desc, u.name`,
    [req.user.org_id],
  );
  res.json({ users: rows });
});

// Admin adds a teammate. They get an email with a link to choose their own password.
router.post('/', adminOnly, async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().email(),
    role: z.enum(['admin', 'agent']),
    categories: z.array(z.enum(CATEGORIES)).default([]),
  }).parse(req.body);
  const taken = await query('select 1 from users where org_id = $1 and lower(email) = $2', [req.user.org_id, body.email]);
  if (taken.rows.length) throw badRequest('Someone with that email is already on this account.');
  // The random placeholder password is never shown; the invite link is the only way in.
  const { default: bcrypt } = await import('bcryptjs');
  const hash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
  const { rows } = await query(
    `insert into users (org_id, email, name, password_hash, role, categories) values ($1,$2,$3,$4,$5,$6) returning *`,
    [req.user.org_id, body.email, body.name, hash, body.role, body.categories],
  );
  await mail.invite(rows[0], signResetToken(rows[0]));
  res.status(201).json({ user: { id: rows[0].id, name: rows[0].name, email: rows[0].email, role: rows[0].role } });
});

router.patch('/:id', adminOnly, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    role: z.enum(['admin', 'agent']).optional(),
    is_active: z.boolean().optional(),
    categories: z.array(z.enum(CATEGORIES)).optional(),
  }).parse(req.body);

  const target = (await query(`select * from users where id = $1 and org_id = $2 and role in ('admin','agent')`, [id, req.user.org_id])).rows[0];
  if (!target) throw notFound('Team member not found.');
  if (id === req.user.id && (body.role === 'agent' || body.is_active === false)) throw badRequest('You cannot remove your own admin access.');

  const fields = Object.keys(body);
  if (!fields.length) return res.json({ ok: true });
  await query(
    `update users set ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} where id = $1`,
    [id, ...fields.map((f) => body[f])],
  );
  // A deactivated agent should not keep tickets nobody is looking at.
  if (body.is_active === false) await query(`update tickets set assignee_id = null where assignee_id = $1 and status in ('open','in_progress','pending')`, [id]);
  res.json({ ok: true });
});

export default router;
