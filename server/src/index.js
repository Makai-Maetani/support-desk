import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { errorHandler } from './errors.js';
import { initRealtime } from './realtime.js';
import { startJobs, stopJobs } from './jobs.js';
import { authenticate } from './auth.js';
import authRoutes from './routes/auth.js';
import ticketRoutes, { attachmentsRouter } from './routes/tickets.js';
import userRoutes from './routes/users.js';
import orgRoutes from './routes/org.js';
import analyticsRoutes from './routes/analytics.js';
import auditRoutes from './routes/audit.js';
import workRoutes from './routes/work.js';
import publicRoutes from './routes/public.js';
import v1Routes from './routes/v1.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function buildApp() {
  const app = express();
  app.set('trust proxy', 1); // we sit behind Render's proxy, so req.ip should be the real client
  // Allow other sites to load /widget.js; the API itself is protected by tokens and keys, not by CORP.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('select 1');
      res.json({ ok: true, time: new Date().toISOString() });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // The embeddable widget and its demo page.
  app.use(express.static(publicDir));

  // The public API sets its own (open) CORS policy, so it is mounted before the strict one below.
  app.use('/api/v1', express.json({ limit: '100kb' }), v1Routes);

  app.use(cors({ origin: [config.clientUrl, 'http://localhost:5173', 'http://127.0.0.1:5173'] }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/auth', authRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/tickets', ticketRoutes);
  app.use('/api/attachments', attachmentsRouter);
  app.use('/api/users', authenticate, userRoutes);
  app.use('/api/org', authenticate, orgRoutes);
  app.use('/api/analytics', authenticate, analyticsRoutes);
  app.use('/api/audit', authenticate, auditRoutes);
  app.use('/api/work', authenticate, workRoutes);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'No such endpoint.' }));
  app.use(errorHandler);
  return app;
}

async function main() {
  if (!config.databaseUrl) {
    console.error('DATABASE_URL is not set. Copy server/.env.example to server/.env and fill it in.');
    process.exit(1);
  }
  await migrate({ quiet: true }); // idempotent, so a fresh Neon database sets itself up on first boot
  const server = http.createServer(buildApp());
  initRealtime(server);
  if (config.jobsEnabled) await startJobs();
  server.listen(config.port, () => console.log(`Support Desk API listening on :${config.port}`));

  const shutdown = async () => {
    console.log('Shutting down...');
    server.close();
    await stopJobs().catch(() => {});
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('Failed to start:', err);
    process.exit(1);
  });
}
