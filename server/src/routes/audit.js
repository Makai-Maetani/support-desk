import { Router } from 'express';
import { query } from '../db.js';
import { adminOnly } from '../auth.js';

const router = Router();

// Organization-wide audit log: who did what, to which ticket, and when.
router.get('/', adminOnly, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = 40;
  const params = [req.user.org_id];
  let where = 'e.org_id = $1';
  if (req.query.type) { params.push(String(req.query.type)); where += ` and e.type = $${params.length}`; }
  if (req.query.actor) { params.push(Number(req.query.actor)); where += ` and e.actor_id = $${params.length}`; }
  const total = await query(`select count(*) as n from ticket_events e where ${where}`, params);
  params.push(size, (page - 1) * size);
  const { rows } = await query(
    `select e.id, e.type, e.from_value, e.to_value, e.meta, e.created_at, e.ticket_id, t.number, t.subject,
            u.name as actor_name, u.role as actor_role,
            fu.name as from_name, tu.name as to_name
     from ticket_events e
     join tickets t on t.id = e.ticket_id
     left join users u on u.id = e.actor_id
     left join users fu on e.type in ('assigned','auto_assigned','unassigned') and fu.id::text = e.from_value
     left join users tu on e.type in ('assigned','auto_assigned','unassigned') and tu.id::text = e.to_value
     where ${where} order by e.created_at desc, e.id desc limit $${params.length - 1} offset $${params.length}`,
    params,
  );
  res.json({ events: rows, total: total.rows[0].n, page, pageSize: size });
});

export default router;
