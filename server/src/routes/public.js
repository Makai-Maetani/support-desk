import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { pool, query } from '../db.js';
import { notFound } from '../errors.js';
import { CATEGORIES } from '../services/tickets.js';
import { intakeTicket } from '../services/intake.js';
import { saveRating } from '../services/ratings.js';

const router = Router();

const formLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests from this address. Please try again in a few minutes.' } });

async function orgBySlug(slug) {
  const { rows } = await query('select * from organizations where slug = $1', [slug]);
  if (!rows[0]) throw notFound('We could not find that help center.');
  return rows[0];
}

router.get('/orgs/:slug', async (req, res) => {
  const org = await orgBySlug(req.params.slug);
  res.json({ org: { name: org.name, slug: org.slug } });
});

// The hosted "contact us" form (no login needed).
router.post('/orgs/:slug/tickets', formLimiter, async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().email('is not a valid email'),
    subject: z.string().trim().min(3).max(200),
    message: z.string().trim().min(3).max(10000),
    category: z.enum(CATEGORIES).optional(),
    website: z.string().optional(), // honeypot: real people never see or fill this field
  }).parse(req.body);
  if (body.website) return res.status(201).json({ ok: true }); // pretend it worked so bots move on
  const org = await orgBySlug(req.params.slug);
  const ticket = await intakeTicket({ org, ...body, source: 'web' });
  res.status(201).json({ ok: true, number: ticket.number });
});

// Rating links in "your ticket was resolved" emails land here (the token is the credential).
router.get('/rate/:token', async (req, res) => {
  const { rows } = await query(
    `select t.id, t.number, t.subject, a.name as agent_name, (select count(*) from csat_ratings c where c.ticket_id = t.id) as rated
     from tickets t left join users a on a.id = t.assignee_id where t.rating_token = $1`, [req.params.token]);
  if (!rows[0]) throw notFound('This rating link is not valid.');
  const t = rows[0];
  res.json({ number: t.number, subject: t.subject, agent: t.agent_name ? t.agent_name.split(' ')[0] : null, alreadyRated: t.rated > 0 });
});

router.post('/rate/:token', formLimiter, async (req, res) => {
  const body = z.object({ score: z.number().int().min(1).max(5), comment: z.string().max(1000).optional() }).parse(req.body);
  const { rows } = await pool.query('select id from tickets where rating_token = $1', [req.params.token]);
  if (!rows[0]) throw notFound('This rating link is not valid.');
  await saveRating({ ticketId: rows[0].id, score: body.score, comment: body.comment });
  res.status(201).json({ ok: true });
});

export default router;
