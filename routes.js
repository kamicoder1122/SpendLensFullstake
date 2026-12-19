const bcrypt = require("bcryptjs");
const { query, withTransaction } = require("./db");
const { HttpError, str, amount, oneOf, dateStr, intId, todayStr } = require("./http");
const { signToken, requireUser } = require("./auth");
const { loadAll } = require("./data");
const { summarize, forecast, ruleInsights, ruleAnswer } = require("./finance");
const ai = require("./ai");
const { seedDemo } = require("./demo");

const METHODS = ["Cash", "JazzCash", "Easypaisa", "Bank"];
const DEFAULT_BUDGETS = [["Inventory", 25000], ["Transport", 10000], ["Bills", 8000], ["Rent", 12000]];
// A fixed hash to compare against when the email doesn't exist (keeps login timing uniform).
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const routes = [];
const route = (method, pattern, handler, { auth = true } = {}) =>
  routes.push({ method, re: new RegExp("^" + pattern.replace(/:\w+/g, "([^/]+)") + "$"), handler, auth });

// ---------- health ----------
route("GET", "/health", async () => {
  await query("select 1");
  return { ok: true, ai: ai.enabled() ? "anthropic" : "rule-based" };
}, { auth: false });

// ---------- auth ----------
route("POST", "/auth/register", async ({ body }) => {
  const name = str(body.name, "Business name", { max: 100 });
  const email = str(body.email, "Email", { max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  const password = str(body.password, "Password", { min: 6, max: 128 });
  if (password.length < 6) throw new HttpError(400, "Password must be at least 6 characters.");
  const hash = await bcrypt.hash(password, 10);
  try {
    const user = await withTransaction(async (c) => {
      const u = (await c.query("insert into users(email,password_hash) values($1,$2) returning id", [email, hash])).rows[0];
      await c.query("insert into settings(user_id,business_name) values($1,$2)", [u.id, name]);
      for (const [cat, limit] of DEFAULT_BUDGETS) {
        await c.query("insert into budgets(user_id,category,monthly_limit) values($1,$2,$3)", [u.id, cat, limit]);
      }
      return u;
    });
    return { status: 201, body: { token: signToken(user.id), user: { id: user.id, email, name } } };
  } catch (e) {
    if (e.code === "23505") throw new HttpError(409, "An account with this email already exists.");
    throw e;
  }
}, { auth: false });

route("POST", "/auth/login", async ({ body }) => {
  const email = str(body.email, "Email", { max: 254 }).toLowerCase();
  const password = str(body.password, "Password", { max: 128 });
  const r = await query(
    `select u.id, u.password_hash, s.business_name from users u left join settings s on s.user_id=u.id where u.email=$1`,
    [email]
  );
  const u = r.rows[0];
  const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok) throw new HttpError(401, "Invalid email or password.");
  return { token: signToken(u.id), user: { id: u.id, email, name: u.business_name } };
}, { auth: false });

route("GET", "/auth/me", async ({ userId }) => {
  const r = await query(
    `select u.id, u.email, s.business_name as name from users u left join settings s on s.user_id=u.id where u.id=$1`,
    [userId]
  );
  if (!r.rows[0]) throw new HttpError(401, "Account no longer exists.");
  return { user: r.rows[0] };
});

// ---------- bootstrap ----------
route("GET", "/data", async ({ userId }) => loadAll(userId));

// ---------- transactions ----------
route("POST", "/transactions", async ({ userId, body }) => {
  const r = await query(
    `insert into transactions(user_id,name,amount,type,category,payment,date)
     values($1,$2,$3,$4,$5,$6,$7)
     returning id, name, amount, type, category, payment, date, debt_id as "debtId"`,
    [
      userId,
      str(body.name, "Description", { max: 200 }),
      amount(body.amount, "Amount"),
      oneOf(body.type, "Type", ["income", "expense"]),
      str(body.category, "Category", { max: 60 }),
      oneOf(body.payment, "Payment method", METHODS),
      dateStr(body.date, "Date"),
    ]
  );
  return { status: 201, body: r.rows[0] };
});

route("DELETE", "/transactions/:id", async ({ userId, params }) => {
  const id = intId(params[0]);
  const t = (await query("select debt_id from transactions where id=$1 and user_id=$2", [id, userId])).rows[0];
  if (!t) throw new HttpError(404, "Transaction not found.");
  if (t.debt_id) throw new HttpError(400, "This is a credit sale linked to an udhaar record and can't be deleted here.");
  await query("delete from transactions where id=$1 and user_id=$2", [id, userId]);
  return { ok: true };
});

// ---------- budgets ----------
route("POST", "/budgets", async ({ userId, body }) => {
  await query(
    `insert into budgets(user_id,category,monthly_limit) values($1,$2,$3)
     on conflict (user_id,category) do update set monthly_limit=excluded.monthly_limit`,
    [userId, str(body.category, "Category", { max: 60 }), amount(body.limit, "Monthly limit")]
  );
  const r = await query(`select id, category, monthly_limit as "limit" from budgets where user_id=$1 order by id`, [userId]);
  return { status: 201, body: { budgets: r.rows } };
});

route("DELETE", "/budgets/:id", async ({ userId, params }) => {
  const r = await query("delete from budgets where id=$1 and user_id=$2", [intId(params[0]), userId]);
  if (!r.rowCount) throw new HttpError(404, "Budget not found.");
  return { ok: true };
});

// ---------- udhaar (customer credit) ----------
route("POST", "/debts", async ({ userId, body }) => {
  const name = str(body.name, "Customer name", { max: 100 });
  const phone = str(body.phone, "Phone", { max: 30, optional: true });
  const amt = amount(body.amount, "Amount");
  const due = dateStr(body.due, "Due date");
  const saleDate = body.date ? dateStr(body.date, "Date") : todayStr();
  const debt = await withTransaction(async (c) => {
    const d = (await c.query(
      `insert into debts(user_id,name,phone,original_amount,due_date) values($1,$2,$3,$4,$5)
       returning id, name, phone, original_amount as "originalAmount", paid_amount as "paidAmount", due_date as due`,
      [userId, name, phone, amt, due]
    )).rows[0];
    // The credit sale counts as income once; later collections only move cash/bank balances.
    await c.query(
      `insert into transactions(user_id,name,amount,type,category,payment,date,debt_id)
       values($1,$2,$3,'income','Sales','Credit',$4,$5)`,
      [userId, "Credit sale - " + name, amt, saleDate, d.id]
    );
    return { ...d, payments: [] };
  });
  return { status: 201, body: debt };
});

route("POST", "/debts/:id/payments", async ({ userId, params, body }) => {
  const id = intId(params[0]);
  const amt = amount(body.amount, "Payment amount");
  const method = oneOf(body.method, "Payment method", METHODS);
  const date = body.date ? dateStr(body.date, "Date") : todayStr();
  const exists = (await query("select original_amount - paid_amount as remaining from debts where id=$1 and user_id=$2", [id, userId])).rows[0];
  if (!exists) throw new HttpError(404, "Udhaar record not found.");
  // Single atomic statement: only records the payment if it doesn't exceed the remaining balance.
  const r = await query(
    `with upd as (
       update debts set paid_amount = paid_amount + $3
       where id=$1 and user_id=$2 and original_amount - paid_amount >= $3
       returning id
     )
     insert into debt_payments(debt_id,user_id,amount,method,date)
     select id,$2,$3,$4,$5 from upd
     returning id, debt_id as "debtId", amount, method, date`,
    [id, userId, amt, method, date]
  );
  if (!r.rows[0]) throw new HttpError(400, `Payment can't be more than the remaining balance (Rs. ${exists.remaining}).`);
  return { status: 201, body: r.rows[0] };
});

// ---------- settings ----------
route("PUT", "/settings", async ({ userId, body }) => {
  const r = await query(
    `update settings set business_name=$2, monthly_budget=$3, opening_cash=$4, opening_bank=$5 where user_id=$1
     returning business_name as name, monthly_budget as budget, opening_cash as "openingCash", opening_bank as "openingBank"`,
    [
      userId,
      str(body.name, "Business name", { max: 100, optional: true }) || "My Business",
      amount(body.budget, "Monthly budget", { allowZero: true }),
      amount(body.openingCash, "Opening cash", { allowZero: true }),
      amount(body.openingBank, "Opening bank balance", { allowZero: true }),
    ]
  );
  return r.rows[0];
});

// ---------- demo data ----------
route("POST", "/demo/seed", async ({ userId }) => {
  const n = (await query("select count(*)::int as n from transactions where user_id=$1", [userId])).rows[0].n;
  if (n > 0) throw new HttpError(409, "Demo data can only be loaded into an empty account.");
  await withTransaction((c) => seedDemo(c, userId));
  return { ok: true };
});

// ---------- AI ----------
route("POST", "/ai/chat", async ({ userId, body }) => {
  const message = str(body.message, "Message", { max: 1000 });
  const summary = summarize(await loadAll(userId));
  const history = (Array.isArray(body.history) ? body.history : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1000) }));
  // Anthropic requires the conversation to start with a user turn and alternate roles.
  const msgs = [];
  for (const m of [...history, { role: "user", content: message }]) {
    if (msgs.length && msgs[msgs.length - 1].role === m.role) msgs[msgs.length - 1].content += "\n" + m.content;
    else msgs.push(m);
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  const reply = await ai.complete({ system: ai.SYSTEM(summary), messages: msgs, maxTokens: 500 });
  if (reply) return { reply, source: "ai" };
  return { reply: ruleAnswer(message, summary), source: "rules" };
});

route("POST", "/ai/insights", async ({ userId }) => {
  const summary = summarize(await loadAll(userId));
  const alerts = ruleInsights(summary);
  const next = forecast(summary);
  let narrative = null;
  if (summary.transactionCount > 0) {
    narrative = await ai.complete({
      system: ai.SYSTEM(summary),
      messages: [{ role: "user", content: "Give a short financial health summary of this business and exactly 3 specific, actionable cost-saving or cash-flow suggestions. Use plain text with short lines, no markdown symbols." }],
      maxTokens: 450,
    });
  }
  return {
    totals: summary.totals,
    alerts,
    forecastNextMonth: next,
    narrative,
    source: narrative ? "ai" : "rules",
  };
});

module.exports = { routes, requireUser };
