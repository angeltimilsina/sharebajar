import "server-only";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * Treasury database. Production: PostgreSQL via DATABASE_URL (Neon, Supabase,
 * RDS, Vercel Postgres…). Local development: embedded Postgres (PGlite) under
 * .data/ — same SQL dialect, no setup. Serverless hosts have an ephemeral
 * filesystem, so DATABASE_URL is required in production.
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  kind: "postgres" | "pglite";
}

const SCHEMA = `
create table if not exists admins (
  address text primary key,
  chain_type text not null,
  role text not null check (role in ('viewer','operator','admin','owner')),
  label text,
  added_by text not null,
  created_at timestamptz not null default now()
);
create table if not exists treasuries (
  id text primary key,
  chain text not null,
  chain_type text not null,
  environment text not null default 'mainnet',
  label text not null,
  address text not null,
  kind text not null,
  status text not null default 'registered',
  ownership text,
  inspection text,
  fee_config text,
  integrity text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chain, address, kind)
);
create table if not exists change_requests (
  id text primary key,
  treasury_id text,
  action text not null,
  payload text not null,
  payload_hash text not null,
  status text not null default 'pending',
  requested_by text not null,
  requester_signature text not null,
  approvals text not null default '[]',
  reason text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create table if not exists swap_intents (
  id text primary key,
  chain text not null,
  provider text not null,
  mode text not null,
  tx_hash text,
  request_id text,
  taker text not null,
  treasury_id text,
  fee_token text,
  fee_account text,
  fee_bps integer not null default 0,
  expected_fee numeric,
  provider_share_bps integer not null default 0,
  quote_out numeric,
  slippage_bps integer,
  environment text not null default 'mainnet',
  is_test boolean not null default false,
  status text not null default 'submitted',
  status_detail text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chain, tx_hash)
);
create table if not exists revenue_events (
  id text primary key,
  chain text not null,
  tx_hash text not null,
  log_index integer not null default 0,
  treasury_id text,
  fee_recipient text not null,
  token text not null,
  token_symbol text,
  decimals integer not null,
  amount_raw numeric not null,
  amount numeric not null,
  gross_amount numeric,
  provider_share numeric not null default 0,
  direction text not null,
  source text not null,
  provider text,
  is_revenue boolean not null,
  status text not null,
  confirmations integer not null default 0,
  block_number bigint,
  block_hash text,
  block_time timestamptz,
  usd_price numeric,
  usd_value numeric,
  price_source text,
  intent_id text,
  expected_amount numeric,
  reconciliation text,
  environment text not null default 'mainnet',
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chain, tx_hash, log_index, fee_recipient)
);
create index if not exists revenue_events_time on revenue_events (block_time);
create table if not exists ledger (
  seq bigserial primary key,
  event_id text,
  entry_type text not null,
  account text not null,
  token text not null,
  amount numeric not null,
  usd_value numeric,
  memo text,
  prev_hash text not null,
  hash text not null,
  created_at timestamptz not null default now()
);
create table if not exists expenses (
  id text primary key,
  chain text not null,
  tx_hash text not null,
  treasury_id text,
  native_fee numeric not null,
  native_symbol text not null,
  usd_value numeric,
  kind text not null,
  block_time timestamptz,
  unique (chain, tx_hash)
);
create table if not exists index_cursors (
  treasury_id text not null,
  account text not null,
  cursor text,
  updated_at timestamptz not null default now(),
  primary key (treasury_id, account)
);
create table if not exists audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text,
  role text,
  action text not null,
  target text,
  outcome text not null,
  details text,
  ip text
);
create table if not exists alerts (
  id bigserial primary key,
  at timestamptz not null default now(),
  severity text not null,
  kind text not null,
  message text not null,
  details text,
  acknowledged_by text,
  acknowledged_at timestamptz
);
create table if not exists validation_runs (
  id bigserial primary key,
  treasury_id text not null,
  check_key text not null,
  outcome text not null,
  details text,
  at timestamptz not null default now()
);
create table if not exists token_metadata (
  id text primary key,
  json text not null,
  created_at timestamptz not null default now()
);
create table if not exists token_launches (
  mint text primary key,
  chain text not null,
  name text not null,
  symbol text not null,
  creator text not null,
  signature text not null,
  metadata_uri text,
  fixed_supply boolean not null,
  freeze_revoked boolean not null,
  supply text not null,
  decimals int not null,
  created_at timestamptz not null default now()
);
create table if not exists profiles (
  id text primary key,
  created_at timestamptz not null default now()
);
create table if not exists profile_wallets (
  address text primary key,
  profile_id text not null,
  chain_type text not null,
  label text,
  verified_at timestamptz not null default now()
);
create index if not exists profile_wallets_profile on profile_wallets (profile_id);
create table if not exists subscriptions (
  id text primary key,
  profile_id text not null,
  plan text not null,
  period_end timestamptz not null,
  chain text not null,
  signature text not null unique,
  payer text not null,
  amount_raw text not null,
  created_at timestamptz not null default now()
);
create index if not exists subscriptions_profile on subscriptions (profile_id);
alter table token_launches add column if not exists group_id text;
alter table token_launches add column if not exists source text;
create index if not exists token_launches_group on token_launches (group_id);
create table if not exists token_profiles (
  chain text not null,
  token text not null,
  image text,
  description text,
  website text,
  twitter text,
  telegram text,
  discord text,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (chain, token)
);
create table if not exists launch_fee_settings (
  id text primary key,
  schedule text,
  solana_recipient text,
  evm_recipient text,
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create table if not exists accounts (
  profile_id text primary key,
  display_name text not null,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists connect_tokens (
  token_hash text primary key,
  profile_id text not null,
  bajar_address text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists commerce_quotes (
  id text primary key,
  offer_id text not null,
  wallet text not null,
  chain_type text not null,
  payload text not null,
  hash text not null,
  message text not null,
  sandbox boolean not null,
  expires_at timestamptz not null,
  used_order_id text,
  created_at timestamptz not null default now()
);
create table if not exists commerce_orders (
  id text primary key,
  idempotency_key text not null unique,
  quote_id text not null unique,
  wallet text not null,
  chain_type text not null,
  sandbox boolean not null,
  status text not null,
  title text not null,
  merchant text not null,
  retailer text not null,
  quantity int not null,
  asset text not null,
  network text not null,
  crypto_amount text not null,
  customer_total_usd numeric not null,
  merchant_settlement_usd numeric not null,
  bajar_fee_usd numeric not null,
  commission_usd numeric not null,
  network_fee_usd numeric not null,
  refunded_usd numeric not null default 0,
  signature text not null,
  shipping_enc text,
  risk text,
  events text not null default '[]',
  ip_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists commerce_orders_wallet on commerce_orders (wallet);
alter table commerce_orders add column if not exists details_enc text;
alter table commerce_orders add column if not exists profile_id text;
create index if not exists commerce_orders_profile on commerce_orders (profile_id);
create table if not exists shopping_profiles (
  profile_id text primary key,
  data_enc text not null,
  updated_at timestamptz not null default now()
);
create table if not exists store_accounts (
  profile_id text not null,
  store text not null,
  account_name text,
  token_enc text,
  scopes text,
  connected_at timestamptz not null default now(),
  primary key (profile_id, store)
);
create table if not exists auth_sessions (
  sid text primary key,
  address text not null,
  chain_type text not null,
  pq text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists auth_sessions_address on auth_sessions (address);
create table if not exists creator_projects (
  id text primary key,
  slug text not null unique,
  owner_profile_id text not null,
  owner_address text not null,
  name text not null,
  tagline text not null default '',
  description text not null default '',
  category text not null default 'other',
  links text not null default '{}',
  roadmap text not null default '[]',
  tokenomics text not null default '{}',
  status text not null default 'draft',
  verification text not null default '{"level":"none"}',
  compliance text not null default '{"status":"not_started"}',
  launch text,
  sponsored boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists creator_projects_owner on creator_projects (owner_profile_id);
create table if not exists creator_members (
  project_id text not null,
  address text not null,
  role text not null check (role in ('owner','admin','moderator','member')),
  joined_at timestamptz not null default now(),
  primary key (project_id, address)
);
create table if not exists creator_announcements (
  id text primary key,
  project_id text not null,
  author text not null,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create table if not exists community_pools (
  id text primary key,
  project_id text not null,
  kind text not null check (kind in ('development','liquidity','rewards','treasury','custom')),
  name text not null,
  objective text not null,
  network text not null,
  goal_units text not null,
  token_address text not null,
  beneficiary text not null,
  signers text not null,
  threshold int not null,
  deadline timestamptz not null,
  milestones text not null,
  withdrawal_conditions text not null,
  risks text not null,
  rights text not null,
  contract_address text,
  deploy_tx text,
  deploy_block bigint,
  synced_block bigint,
  status text not null default 'draft',
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists community_pools_project on community_pools (project_id);
create table if not exists pool_events (
  pool_id text not null,
  tx_hash text not null,
  log_index int not null,
  block bigint not null,
  kind text not null,
  address text,
  amount_units text,
  milestone int,
  at timestamptz,
  primary key (tx_hash, log_index)
);
create index if not exists pool_events_pool on pool_events (pool_id, block);
create table if not exists governance_proposals (
  id text primary key,
  project_id text not null,
  pool_id text,
  kind text not null check (kind in ('general','treasury_expenditure','milestone_approval','parameter')),
  title text not null,
  body text not null,
  options text not null,
  voting text not null check (voting in ('one_member_one_vote','contribution_weighted')),
  milestone int,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists governance_proposals_project on governance_proposals (project_id, created_at desc);
create table if not exists governance_votes (
  proposal_id text not null,
  voter text not null,
  choice text not null,
  weight text not null,
  message text not null,
  signature text not null,
  created_at timestamptz not null default now(),
  primary key (proposal_id, voter)
);
create table if not exists governance_comments (
  id text primary key,
  proposal_id text not null,
  author text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create table if not exists creator_audit (
  seq bigserial primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  entity text not null,
  entity_id text not null,
  payload text not null,
  prev_hash text not null,
  hash text not null
);
`;

const g = globalThis as unknown as { __sbDb?: Promise<Db> };

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import("pg");
    // pg >= 8.16 reads sslmode from the URL and lets it override the `ssl`
    // option below (sslmode=require now means verify-full), which made the
    // connection fail for providers with their own CA. TLS is configured
    // here instead. Set DATABASE_CA_CERT (PEM) to verify the server certificate.
    const u = new URL(url);
    const wantsTls = /^(require|verify-ca|verify-full|prefer)$/.test(u.searchParams.get("sslmode") ?? "") || /neon|supabase|amazonaws/.test(url);
    for (const k of ["sslmode", "sslrootcert", "uselibpqcompat"]) u.searchParams.delete(k);
    const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
    const ssl = ca ? { ca, rejectUnauthorized: true } : wantsTls ? { rejectUnauthorized: false } : undefined;
    const pool = new Pool({ connectionString: u.toString(), max: 5, connectionTimeoutMillis: 10_000, ssl });
    const db: Db = { kind: "postgres", query: async (sql, params) => (await pool.query(sql, params as unknown[])).rows };
    // Serverless starts many instances at once after a deploy; concurrent
    // "create … if not exists" / "alter … add column if not exists" can fail
    // with duplicate-object races. Apply the schema under an advisory lock.
    const c = await pool.connect();
    try {
      await c.query("select pg_advisory_lock(74201001)");
      for (let i = 0; ; i++) {
        try { await c.query(SCHEMA); break; } catch (e) {
          if (i >= 2 || !/already exists|duplicate key|concurrently/i.test(String(e))) throw e;
        }
      }
    } finally {
      await c.query("select pg_advisory_unlock(74201001)").catch(() => {});
      c.release();
    }
    return db;
  }
  if (process.env.NODE_ENV === "production" && process.env.VERCEL) {
    throw new Error("DATABASE_URL is required in production (serverless filesystem is not persistent).");
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.TREASURY_PGLITE_DIR || path.join(process.cwd(), ".data", "treasury-db");
  if (dir !== "memory://") mkdirSync(dir, { recursive: true });
  const pg = new PGlite(dir);
  await pg.exec(SCHEMA);
  return { kind: "pglite", query: async (sql, params) => (await pg.query(sql, params as unknown[])).rows as never };
}

export function db(): Promise<Db> {
  return (g.__sbDb ??= open().catch((e) => { g.__sbDb = undefined; throw e; }));
}

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db()).query<T>(sql, params);
}

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

/** Test helper: use an in-memory database. */
export function __useMemoryDb() {
  process.env.TREASURY_PGLITE_DIR = "memory://";
  g.__sbDb = undefined;
}

/** Database health for /api/health: connects or not, with a short error (no URL or host). */
export async function dbHealth(): Promise<{ ok: boolean; kind?: string; error?: string }> {
  try {
    const d = await db();
    await d.query("select 1");
    return { ok: true, kind: d.kind };
  } catch (e) {
    const m = String(e instanceof Error ? e.message : e);
    return { ok: false, error: m.replace(/postgres(ql)?:\/\/\S+/gi, "[url]").replace(/\b[\w-]+(\.[\w-]+)+\.(com|net|io|co|tech|app|cloud|dev)\b/gi, "[host]").slice(0, 160) };
  }
}
