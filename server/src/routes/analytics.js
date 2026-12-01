import { Router } from 'express';
import { staffOnly } from '../auth.js';
import { forbidden } from '../errors.js';
import { agentReviews, agentStats, overview } from '../services/analytics.js';

const router = Router();
router.use(staffOnly);

const daysParam = (req) => [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;

router.get('/overview', async (req, res) => res.json(await overview(req.user.org_id, daysParam(req))));

// Admins see every agent. Agents see only their own numbers (plus the team average to compare against).
router.get('/agents', async (req, res) => {
  const days = daysParam(req);
  const isAdmin = req.user.role === 'admin';
  const agents = await agentStats(req.user.org_id, days, isAdmin ? null : req.user.id);
  let team = null;
  if (!isAdmin) {
    const all = await agentStats(req.user.org_id, days);
    const avg = (key) => {
      const vals = all.map((a) => a[key]).filter((v) => v != null);
      return vals.length ? Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * 10) / 10 : null;
    };
    team = { score: avg('score'), avgFirstResponseMin: avg('avgFirstResponseMin'), avgResolutionMin: avg('avgResolutionMin'), slaRate: avg('slaRate'), avgScore: avg('avgScore') };
  }
  res.json({ agents, team, days });
});

router.get('/agents/:id/reviews', async (req, res) => {
  const id = Number(req.params.id);
  if (req.user.role !== 'admin' && id !== req.user.id) throw forbidden();
  res.json({ reviews: await agentReviews(req.user.org_id, id, daysParam(req)) });
});

export default router;
