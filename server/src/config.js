// All configuration comes from environment variables (see .env.example).
// A local .env file is loaded if it exists; real environment variables always win.
try { process.loadEnvFile?.(); } catch { /* no .env file, e.g. on Render where variables are set in the dashboard */ }

function cleanDbUrl(url) {
  if (!url) return url;
  try {
    const u = new URL(url);
    u.searchParams.delete('channel_binding'); // node-postgres doesn't need it and some versions choke on it
    return u.toString();
  } catch {
    return url;
  }
}

// Neon's "-pooler" hostname goes through PgBouncer. That is great for normal queries, but job queues and
// migrations want a direct connection, so derive one unless the user provides it explicitly.
function directDbUrl(url) {
  if (process.env.DIRECT_DATABASE_URL) return cleanDbUrl(process.env.DIRECT_DATABASE_URL);
  return url ? url.replace('-pooler', '') : url;
}

const databaseUrl = cleanDbUrl(process.env.DATABASE_URL);

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  databaseUrl,
  directDatabaseUrl: directDbUrl(databaseUrl),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, ''),
  publicApiUrl: (process.env.PUBLIC_API_URL || `http://localhost:${process.env.PORT || 4000}`).replace(/\/$/, ''),
  smtp: {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 465,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  },
  imap: {
    host: process.env.IMAP_HOST || 'imap.gmail.com',
    port: Number(process.env.IMAP_PORT) || 993,
    user: process.env.IMAP_USER || process.env.SMTP_USER || '',
    pass: process.env.IMAP_PASS || process.env.SMTP_PASS || '',
  },
  // Render's free plan blocks SMTP ports, so in production outgoing mail goes through Brevo's HTTPS API instead.
  brevoApiKey: process.env.BREVO_API_KEY || '',
  brevoUrl: (process.env.BREVO_API_URL || 'https://api.brevo.com').replace(/\/$/, ''),
  mailFrom: process.env.MAIL_FROM || process.env.SMTP_USER || '',
  defaultOrgSlug: process.env.DEFAULT_ORG_SLUG || '',
  jobsEnabled: process.env.DISABLE_JOBS !== 'true',
};

export const emailEnabled = () => Boolean(config.brevoApiKey || (config.smtp.user && config.smtp.pass));
export const inboundEnabled = () => Boolean(config.imap.user && config.imap.pass);

if (config.env === 'production' && config.jwtSecret === 'dev-only-secret-change-me') {
  console.error('JWT_SECRET must be set in production.');
  process.exit(1);
}
