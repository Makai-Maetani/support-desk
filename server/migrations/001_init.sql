-- Support Desk schema. Everything is scoped by org_id so one database can host many organizations.

create table organizations (
  id             serial primary key,
  name           text not null,
  slug           text not null unique,
  ticket_counter integer not null default 0,
  settings       jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);

create table users (
  id            serial primary key,
  org_id        integer not null references organizations(id) on delete cascade,
  email         text not null,
  name          text not null,
  password_hash text,                       -- null for customers created by email/API intake
  role          text not null check (role in ('admin', 'agent', 'customer')),
  is_active     boolean not null default true,
  categories    text[] not null default '{}', -- agent specialties, used by category-based assignment
  created_at    timestamptz not null default now()
);
create unique index users_email_unique on users (lower(email));
create index users_org_role_idx on users (org_id, role);

create table tickets (
  id                    serial primary key,
  org_id                integer not null references organizations(id) on delete cascade,
  number                integer not null,       -- per-org ticket number shown to humans (#1042)
  subject               text not null,
  description           text not null,
  status                text not null default 'open'
                          check (status in ('open', 'in_progress', 'pending', 'resolved', 'closed')),
  priority              text not null default 'normal'
                          check (priority in ('low', 'normal', 'high', 'urgent')),
  category              text not null default 'general',
  source                text not null default 'web' check (source in ('web', 'email', 'api')),
  requester_id          integer not null references users(id),
  assignee_id           integer references users(id) on delete set null,
  first_response_due_at timestamptz,
  resolution_due_at     timestamptz,
  first_response_at     timestamptz,
  resolved_at           timestamptz,
  closed_at             timestamptz,
  escalation_level      integer not null default 0,
  reopen_count          integer not null default 0,
  rating_token          text not null unique,
  email_message_id      text,
  metadata              jsonb not null default '{}'::jsonb,
  search                tsvector generated always as
                          (to_tsvector('english', coalesce(subject, '') || ' ' || coalesce(description, ''))) stored,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (org_id, number)
);
create index tickets_org_status_idx   on tickets (org_id, status);
create index tickets_assignee_idx     on tickets (assignee_id);
create index tickets_requester_idx    on tickets (requester_id);
create index tickets_due_idx          on tickets (resolution_due_at) where status in ('open', 'in_progress', 'pending');
create index tickets_search_idx       on tickets using gin (search);
create index tickets_msgid_idx        on tickets (email_message_id) where email_message_id is not null;

create table comments (
  id               serial primary key,
  ticket_id        integer not null references tickets(id) on delete cascade,
  author_id        integer references users(id) on delete set null,
  body             text not null,
  is_internal      boolean not null default false,   -- internal notes are never shown to customers
  via              text not null default 'web',
  email_message_id text,
  created_at       timestamptz not null default now()
);
create index comments_ticket_idx on comments (ticket_id, created_at);
create index comments_msgid_idx  on comments (email_message_id) where email_message_id is not null;

create table attachments (
  id          serial primary key,
  ticket_id   integer not null references tickets(id) on delete cascade,
  comment_id  integer references comments(id) on delete cascade,
  uploader_id integer references users(id) on delete set null,
  filename    text not null,
  mime_type   text not null,
  size        integer not null,
  data        bytea not null,       -- kept in Postgres so the free tier needs no extra storage service
  created_at  timestamptz not null default now()
);
create index attachments_ticket_idx on attachments (ticket_id);

-- The audit log. Analytics (handle time, history, reopen rates) are all derived from this table.
create table ticket_events (
  id         bigserial primary key,
  ticket_id  integer not null references tickets(id) on delete cascade,
  org_id     integer not null references organizations(id) on delete cascade,
  actor_id   integer references users(id) on delete set null,
  type       text not null,
  from_value text,
  to_value   text,
  meta       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index events_ticket_idx on ticket_events (ticket_id, created_at);
create index events_org_idx    on ticket_events (org_id, created_at desc);

create table csat_ratings (
  id         serial primary key,
  ticket_id  integer not null unique references tickets(id) on delete cascade,
  org_id     integer not null references organizations(id) on delete cascade,
  agent_id   integer references users(id) on delete set null,
  score      smallint not null check (score between 1 and 5),
  comment    text,
  created_at timestamptz not null default now()
);
create index ratings_agent_idx on csat_ratings (agent_id, created_at);

create table work_sessions (
  id         serial primary key,
  user_id    integer not null references users(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at   timestamptz
);
create index sessions_user_idx on work_sessions (user_id, started_at);

create table api_keys (
  id              serial primary key,
  org_id          integer not null references organizations(id) on delete cascade,
  name            text not null,
  kind            text not null check (kind in ('publishable', 'secret')),
  key_prefix      text not null,
  key_hash        text not null unique,   -- sha256 of the key
  key_plain       text,                   -- only stored for publishable keys, they are public by design
  allowed_origins text[] not null default '{}',
  created_at      timestamptz not null default now(),
  last_used_at    timestamptz,
  revoked_at      timestamptz
);

create table webhooks (
  id         serial primary key,
  org_id     integer not null references organizations(id) on delete cascade,
  url        text not null,
  secret     text not null,
  events     text[] not null default '{}',
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
