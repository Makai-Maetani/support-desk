import { query } from '../db.js';
import { ACTIVE } from './tickets.js';

const since = (days) => new Date(Date.now() - days * 86400000);
const round = (n, d = 0) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

export async function overview(orgId, days) {
  const from = since(days);
  const [totals, series, byStatus, byPriority, byCategory, csat] = await Promise.all([
    query(
      `select
         count(*) filter (where created_at >= $2) as created,
         count(*) filter (where resolved_at >= $2) as resolved,
         count(*) filter (where status = any($3)) as open_now,
         count(*) filter (where status = any($3) and resolution_due_at < now()) as overdue_now,
         count(*) filter (where status = any($3) and assignee_id is null) as unassigned_now,
         avg(extract(epoch from first_response_at - created_at) / 60) filter (where created_at >= $2 and first_response_at is not null) as avg_first_response_min,
         avg(extract(epoch from resolved_at - created_at) / 60) filter (where resolved_at >= $2) as avg_resolution_min,
         count(*) filter (where resolved_at >= $2 and resolved_at <= resolution_due_at) as sla_met
       from tickets where org_id = $1`,
      [orgId, from, ACTIVE],
    ),
    query(
      `select to_char(d, 'YYYY-MM-DD') as day,
         (select count(*) from tickets t where t.org_id = $1 and t.created_at::date = d::date) as created,
         (select count(*) from tickets t where t.org_id = $1 and t.resolved_at::date = d::date) as resolved
       from generate_series(current_date - ($2::int - 1), current_date, interval '1 day') d order by d`,
      [orgId, days],
    ),
    query('select status as key, count(*) as value from tickets where org_id = $1 group by status', [orgId]),
    query('select priority as key, count(*) as value from tickets where org_id = $1 and status = any($2) group by priority', [orgId, ACTIVE]),
    query('select category as key, count(*) as value from tickets where org_id = $1 and created_at >= $2 group by category order by value desc', [orgId, from]),
    query(
      `select avg(score) as avg, count(*) as total,
         count(*) filter (where score >= 4) as good, count(*) filter (where score = 3) as neutral, count(*) filter (where score <= 2) as bad
       from csat_ratings where org_id = $1 and created_at >= $2`,
      [orgId, from],
    ),
  ]);
  const t = totals.rows[0];
  return {
    days,
    created: t.created, resolved: t.resolved, openNow: t.open_now, overdueNow: t.overdue_now, unassignedNow: t.unassigned_now,
    avgFirstResponseMin: round(t.avg_first_response_min), avgResolutionMin: round(t.avg_resolution_min),
    slaRate: t.resolved ? round((t.sla_met / t.resolved) * 100) : null,
    csat: { avg: round(csat.rows[0].avg, 2), total: csat.rows[0].total, good: csat.rows[0].good, neutral: csat.rows[0].neutral, bad: csat.rows[0].bad },
    series: series.rows, byStatus: byStatus.rows, byPriority: byPriority.rows, byCategory: byCategory.rows,
  };
}

// A single 0-100 number so people can compare at a glance. The weights are shown in the UI too.
//   customer rating 40%   met the SLA 30%   first-reply speed 20%   tickets that stayed solved 10%
export function efficiencyScore({ avgScore, ratedCount, slaRate, avgFirstResponseMin, reopenRate, resolved }) {
  const parts = [];
  if (ratedCount > 0) parts.push([0.4, (avgScore - 1) / 4]);
  if (resolved > 0) {
    parts.push([0.3, slaRate / 100]);
    parts.push([0.1, 1 - Math.min(reopenRate, 1)]);
  }
  if (avgFirstResponseMin != null) parts.push([0.2, Math.max(0, 1 - avgFirstResponseMin / 480)]);
  if (!parts.length) return null;
  const weight = parts.reduce((s, [w]) => s + w, 0);
  return Math.round((parts.reduce((s, [w, v]) => s + w * v, 0) / weight) * 100);
}

export async function agentStats(orgId, days, onlyUserId = null) {
  const from = since(days);
  const { rows } = await query(
    `select u.id, u.name, u.email, u.role, u.categories,
       coalesce(a.assigned, 0) as assigned, coalesce(a.resolved, 0) as resolved, a.avg_first_response_min,
       a.avg_resolution_min, coalesce(a.sla_met, 0) as sla_met, coalesce(a.reopened, 0) as reopened,
       coalesce(a.open_now, 0) as open_now, h.handle_min,
       coalesce(r.good, 0) as good, coalesce(r.neutral, 0) as neutral, coalesce(r.bad, 0) as bad, r.avg_score,
       coalesce(w.minutes_worked, 0) as minutes_worked,
       exists (select 1 from work_sessions s where s.user_id = u.id and s.ended_at is null) as online
     from users u
     left join (
       select assignee_id,
         count(*) filter (where created_at >= $2) as assigned,
         count(*) filter (where resolved_at >= $2) as resolved,
         count(*) filter (where status = any($4)) as open_now,
         avg(extract(epoch from first_response_at - created_at) / 60) filter (where created_at >= $2 and first_response_at is not null) as avg_first_response_min,
         avg(extract(epoch from resolved_at - created_at) / 60) filter (where resolved_at >= $2) as avg_resolution_min,
         count(*) filter (where resolved_at >= $2 and resolved_at <= resolution_due_at) as sla_met,
         count(*) filter (where created_at >= $2 and reopen_count > 0) as reopened
       from tickets where org_id = $1 group by assignee_id
     ) a on a.assignee_id = u.id
     left join (
       -- Handle time: minutes a ticket spent in the "in progress" status, rebuilt from the audit log.
       select t.assignee_id, sum(extract(epoch from s.seg_end - s.seg_start) / 60) as handle_min
       from (
         select e.ticket_id, e.created_at as seg_start, e.to_value,
                coalesce(lead(e.created_at) over (partition by e.ticket_id order by e.created_at, e.id), now()) as seg_end
         from ticket_events e where e.org_id = $1 and e.type = 'status_changed'
       ) s join tickets t on t.id = s.ticket_id
       where s.to_value = 'in_progress' and t.resolved_at >= $2
       group by t.assignee_id
     ) h on h.assignee_id = u.id
     left join (
       select agent_id,
         count(*) filter (where score >= 4) as good, count(*) filter (where score = 3) as neutral,
         count(*) filter (where score <= 2) as bad, avg(score) as avg_score
       from csat_ratings where created_at >= $2 group by agent_id
     ) r on r.agent_id = u.id
     left join (
       select user_id, sum(extract(epoch from coalesce(ended_at, now()) - started_at) / 60) as minutes_worked
       from work_sessions where started_at >= $2 group by user_id
     ) w on w.user_id = u.id
     where u.org_id = $1 and u.is_active and u.role in ('agent', 'admin') and ($3::int is null or u.id = $3)
     order by u.name`,
    [orgId, from, onlyUserId, ACTIVE],
  );

  const agents = rows
    .filter((r) => r.role === 'agent' || r.assigned > 0 || r.minutes_worked > 0)
    .map((r) => {
      const ratedCount = r.good + r.neutral + r.bad;
      const slaRate = r.resolved ? (r.sla_met / r.resolved) * 100 : null;
      const reopenRate = r.resolved ? r.reopened / r.resolved : 0;
      const base = {
        id: r.id, name: r.name, email: r.email, role: r.role, online: r.online,
        assigned: r.assigned, resolved: r.resolved, openNow: r.open_now,
        avgFirstResponseMin: round(r.avg_first_response_min), avgResolutionMin: round(r.avg_resolution_min),
        avgHandleMin: r.resolved && r.handle_min != null ? round(r.handle_min / r.resolved) : null,
        slaRate: round(slaRate), reopenRate: round(reopenRate * 100, 1),
        good: r.good, neutral: r.neutral, bad: r.bad, ratedCount, avgScore: round(r.avg_score, 2),
        hoursWorked: round(r.minutes_worked / 60, 1),
        ticketsPerHour: r.minutes_worked > 0 ? round(r.resolved / (r.minutes_worked / 60), 2) : null,
      };
      return { ...base, score: efficiencyScore({ avgScore: r.avg_score, ratedCount, slaRate, avgFirstResponseMin: r.avg_first_response_min, reopenRate, resolved: r.resolved }) };
    });
  agents.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return agents;
}

export async function agentReviews(orgId, agentId, days, limit = 8) {
  const { rows } = await query(
    `select c.score, c.comment, c.created_at, t.id as ticket_id, t.number, t.subject, u.name as customer_name
     from csat_ratings c join tickets t on t.id = c.ticket_id join users u on u.id = t.requester_id
     where c.org_id = $1 and c.agent_id = $2 and c.created_at >= $3
     order by c.created_at desc limit $4`,
    [orgId, agentId, since(days), limit],
  );
  return rows;
}
