import { Router } from 'express';
import { query } from '../db.js';
import { staffOnly } from '../auth.js';
import { emitStaff } from '../realtime.js';

const router = Router();
router.use(staffOnly);

async function status(userId) {
  const [current, today] = await Promise.all([
    query('select id, started_at from work_sessions where user_id = $1 and ended_at is null order by started_at desc limit 1', [userId]),
    query(
      `select coalesce(sum(extract(epoch from coalesce(ended_at, now()) - started_at)), 0) as seconds
       from work_sessions where user_id = $1 and started_at >= date_trunc('day', now())`,
      [userId],
    ),
  ]);
  return { session: current.rows[0] || null, todaySeconds: Math.round(today.rows[0].seconds) };
}

router.get('/', async (req, res) => res.json(await status(req.user.id)));

router.post('/start', async (req, res) => {
  const open = await query('select 1 from work_sessions where user_id = $1 and ended_at is null', [req.user.id]);
  if (!open.rows.length) await query('insert into work_sessions (user_id) values ($1)', [req.user.id]);
  emitStaff(req.user.org_id, 'presence', { userId: req.user.id, online: true });
  res.json(await status(req.user.id));
});

router.post('/stop', async (req, res) => {
  await query('update work_sessions set ended_at = now() where user_id = $1 and ended_at is null', [req.user.id]);
  emitStaff(req.user.org_id, 'presence', { userId: req.user.id, online: false });
  res.json(await status(req.user.id));
});

export default router;
