import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { query, tx } from '../db.js';
import { authenticate, signToken, signResetToken, verifyResetToken } from '../auth.js';
import { badRequest, HttpError } from '../errors.js';
import { mail } from '../email.js';
import { DEFAULT_SETTINGS } from '../services/tickets.js';

const router = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again in a few minutes.' } });

const password = z.string().min(8, 'must be at least 8 characters').max(100);
const email = z.string().trim().toLowerCase().email('is not a valid email');

const publicUser = (u) => ({ id: u.id, orgId: u.org_id, email: u.email, name: u.name, role: u.role, categories: u.categories });

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'team';

// Create a new organization together with its first admin.
router.post('/register', limiter, async (req, res) => {
  const body = z.object({ orgName: z.string().trim().min(2).max(60), name: z.string().trim().min(2).max(80), email, password }).parse(req.body);
  const user = await tx(async (c) => {
    let slug = slugify(body.orgName);
    const exists = await c.query('select 1 from organizations where slug = $1', [slug]);
    if (exists.rows.length) slug += '-' + Math.random().toString(36).slice(2, 6);
    const org = await c.query('insert into organizations (name, slug, settings) values ($1,$2,$3) returning id', [body.orgName, slug, DEFAULT_SETTINGS]);
    const hash = await bcrypt.hash(body.password, 10);
    const u = await c.query(
      `insert into users (org_id, email, name, password_hash, role) values ($1,$2,$3,$4,'admin') returning *`,
      [org.rows[0].id, body.email, body.name, hash],
    );
    return u.rows[0];
  });
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

router.post('/login', limiter, async (req, res) => {
  const body = z.object({ email, password: z.string().min(1), orgSlug: z.string().optional() }).parse(req.body);
  // The same email can exist in several organizations, so check the password against each account.
  const { rows } = await query(
    `select u.*, o.name as org_name, o.slug as org_slug from users u join organizations o on o.id = u.org_id
     where lower(u.email) = $1 and u.is_active and u.password_hash is not null`, [body.email]);
  const matches = [];
  for (const u of rows) if (await bcrypt.compare(body.password, u.password_hash)) matches.push(u);
  // Same message for "no such user" and "wrong password" so the form can't be used to discover accounts.
  if (!matches.length) throw new HttpError(401, 'Email or password is incorrect.');
  let user = matches[0];
  if (matches.length > 1) {
    const chosen = body.orgSlug && matches.find((m) => m.org_slug === body.orgSlug);
    if (!chosen) {
      return res.status(409).json({ error: 'This email has an account in more than one organization. Choose one.', orgs: matches.map((m) => ({ slug: m.org_slug, name: m.org_name })) });
    }
    user = chosen;
  }
  res.json({ token: signToken(user), user: publicUser(user) });
});

// Customers join an organization's help center by its slug.
router.post('/customer-signup', limiter, async (req, res) => {
  const body = z.object({ slug: z.string().min(1), name: z.string().trim().min(2).max(80), email, password }).parse(req.body);
  const org = (await query('select id, name from organizations where slug = $1', [body.slug])).rows[0];
  if (!org) throw badRequest('We could not find that help center.');
  const existing = (await query('select * from users where org_id = $1 and lower(email) = $2', [org.id, body.email])).rows[0];
  if (existing) {
    // A customer created through email or the API has no password yet. We never let someone claim that
    // account without proving they own the inbox, so we email a link instead.
    if (existing.role === 'customer' && !existing.password_hash) {
      await mail.passwordReset(existing, signResetToken(existing), org.name);
      return res.status(202).json({ message: 'You already have tickets with us. Check your email for a link to set your password.' });
    }
    throw badRequest('An account with that email already exists here. Try logging in.');
  }
  const hash = await bcrypt.hash(body.password, 10);
  const { rows } = await query(
    `insert into users (org_id, email, name, password_hash, role) values ($1,$2,$3,$4,'customer') returning *`,
    [org.id, body.email, body.name, hash],
  );
  res.status(201).json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
});

router.post('/forgot', limiter, async (req, res) => {
  const body = z.object({ email }).parse(req.body);
  // One link per account, since the same email can belong to several organizations.
  const { rows } = await query(
    `select u.*, o.name as org_name from users u join organizations o on o.id = u.org_id where lower(u.email) = $1 and u.is_active`, [body.email]);
  for (const user of rows) await mail.passwordReset(user, signResetToken(user), user.org_name);
  res.json({ message: 'If that email has an account, a reset link is on its way.' });
});

router.post('/reset', limiter, async (req, res) => {
  const body = z.object({ token: z.string().min(10), password }).parse(req.body);
  const user = await verifyResetToken(body.token);
  if (!user) throw badRequest('This link has expired or was already used. Request a new one.');
  const hash = await bcrypt.hash(body.password, 10);
  const { rows } = await query('update users set password_hash = $1 where id = $2 returning *', [hash, user.id]);
  res.json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
});

router.get('/me', authenticate, async (req, res) => {
  const org = (await query('select id, name, slug from organizations where id = $1', [req.user.org_id])).rows[0];
  res.json({ user: publicUser(req.user), org });
});

router.patch('/me', authenticate, async (req, res) => {
  const body = z.object({ name: z.string().trim().min(2).max(80).optional(), currentPassword: z.string().optional(), newPassword: password.optional() }).parse(req.body);
  if (body.newPassword) {
    const { rows } = await query('select password_hash from users where id = $1', [req.user.id]);
    if (!body.currentPassword || !(await bcrypt.compare(body.currentPassword, rows[0].password_hash || ''))) throw badRequest('Your current password is incorrect.');
    await query('update users set password_hash = $1 where id = $2', [await bcrypt.hash(body.newPassword, 10), req.user.id]);
  }
  if (body.name) await query('update users set name = $1 where id = $2', [body.name, req.user.id]);
  const { rows } = await query('select * from users where id = $1', [req.user.id]);
  res.json({ user: publicUser(rows[0]) });
});

export default router;
