-- The same person can have an account in several organizations (an admin at company A can also be a
-- customer of company B). Email addresses are now unique per organization instead of globally.
drop index if exists users_email_unique;
create unique index users_org_email_unique on users (org_id, lower(email));
create index users_email_idx on users (lower(email));
