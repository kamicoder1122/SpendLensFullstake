const { Pool, types } = require("pg");
const { HttpError } = require("./http");

// Return numbers/dates in the shapes the frontend expects.
types.setTypeParser(1700, (v) => parseFloat(v)); // numeric
types.setTypeParser(20, (v) => parseInt(v, 10)); // bigint
types.setTypeParser(1082, (v) => v); // date -> 'YYYY-MM-DD' string

const SCHEMA = `
create table if not exists users (
  id serial primary key,
  email text unique not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table if not exists settings (
  user_id int primary key references users(id) on delete cascade,
  business_name text not null default 'My Business',
  monthly_budget numeric(14,2) not null default 50000 check (monthly_budget >= 0),
  opening_cash numeric(14,2) not null default 0 check (opening_cash >= 0),
  opening_bank numeric(14,2) not null default 0 check (opening_bank >= 0)
);
create table if not exists debts (
  id serial primary key,
  user_id int not null references users(id) on delete cascade,
  name text not null,
  phone text not null default '',
  original_amount numeric(14,2) not null check (original_amount > 0),
  paid_amount numeric(14,2) not null default 0 check (paid_amount >= 0),
  due_date date not null,
  created_at timestamptz not null default now(),
  check (paid_amount <= original_amount)
);
create index if not exists debts_user_idx on debts(user_id);
create table if not exists transactions (
  id serial primary key,
  user_id int not null references users(id) on delete cascade,
  name text not null,
  amount numeric(14,2) not null check (amount > 0),
  type text not null check (type in ('income','expense')),
  category text not null,
  payment text not null check (payment in ('Cash','JazzCash','Easypaisa','Bank','Credit')),
  date date not null,
  debt_id int references debts(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists transactions_user_date_idx on transactions(user_id, date desc, id desc);
create table if not exists debt_payments (
  id serial primary key,
  debt_id int not null references debts(id) on delete cascade,
  user_id int not null references users(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  method text not null check (method in ('Cash','JazzCash','Easypaisa','Bank')),
  date date not null,
  created_at timestamptz not null default now()
);
create index if not exists debt_payments_debt_idx on debt_payments(debt_id);
create table if not exists budgets (
  id serial primary key,
  user_id int not null references users(id) on delete cascade,
  category text not null,
  monthly_limit numeric(14,2) not null check (monthly_limit > 0),
  unique (user_id, category)
);
`;

let pool;
let schemaReady;

function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new HttpError(500, "Server is missing DATABASE_URL. Add it in your Vercel project environment variables.");
    }
    // Small pool: each serverless instance only needs a couple of connections.
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
    pool.on("error", () => {}); // idle-client errors must not crash the function
  }
  return pool;
}

// Creates tables on first request of each cold start (idempotent, guarded by an advisory lock
// so concurrent cold starts don't race).
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      const client = await getPool().connect();
      try {
        await client.query("select pg_advisory_lock(727001)");
        await client.query(SCHEMA);
        await client.query("select pg_advisory_unlock(727001)");
      } finally {
        client.release();
      }
    })().catch((e) => {
      schemaReady = null;
      throw e;
    });
  }
  return schemaReady;
}

async function query(text, params) {
  await ensureSchema();
  return getPool().query(text, params);
}

async function withTransaction(fn) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (e) {
    try { await client.query("rollback"); } catch {}
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { query, withTransaction, SCHEMA };
