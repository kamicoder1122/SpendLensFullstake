// End-to-end API test. Works against local or deployed instances:
//   BASE_URL=http://localhost:3000 node scripts/smoke-test.js
//   BASE_URL=https://your-app.vercel.app node scripts/smoke-test.js
const BASE = process.env.BASE_URL || "http://localhost:3000";
let pass = 0, fail = 0;

async function call(method, path, { body, token } = {}) {
  const res = await fetch(BASE + "/api" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? "  -> " + JSON.stringify(extra) : "")); }
}

(async () => {
  const stamp = Date.now();
  const email = `test${stamp}@example.com`, email2 = `other${stamp}@example.com`;
  const today = new Date().toISOString().slice(0, 10);

  console.log("Health & auth");
  let r = await call("GET", "/health");
  check("health ok", r.status === 200 && r.data.ok, r);
  r = await call("GET", "/data");
  check("data requires auth (401)", r.status === 401, r);
  r = await call("POST", "/auth/register", { body: { name: "Test Shop", email, password: "abc" } });
  check("short password rejected (400)", r.status === 400, r);
  r = await call("POST", "/auth/register", { body: { name: "Test Shop", email, password: "secret123" } });
  check("register (201 + token)", r.status === 201 && r.data.token, r);
  const token = r.data.token;
  r = await call("POST", "/auth/register", { body: { name: "Test Shop", email, password: "secret123" } });
  check("duplicate email (409)", r.status === 409, r);
  r = await call("POST", "/auth/login", { body: { email, password: "wrongpass" } });
  check("wrong password (401)", r.status === 401, r);
  r = await call("POST", "/auth/login", { body: { email: "nobody@example.com", password: "whatever1" } });
  check("unknown user (401)", r.status === 401, r);
  r = await call("POST", "/auth/login", { body: { email: email.toUpperCase(), password: "secret123" } });
  check("login (case-insensitive email)", r.status === 200 && r.data.token, r);
  r = await call("GET", "/auth/me", { token });
  check("me returns user", r.status === 200 && r.data.user.email === email, r);
  r = await call("GET", "/data", { token: token + "x" });
  check("tampered token rejected", r.status === 401, r);

  console.log("Bootstrap data");
  r = await call("GET", "/data", { token });
  check("default budgets seeded (4)", r.data.budgets.length === 4, r.data.budgets);
  check("settings shape", r.data.settings.name === "Test Shop" && r.data.settings.budget === 50000, r.data.settings);
  check("starts empty", r.data.transactions.length === 0 && r.data.debts.length === 0);

  console.log("Transactions");
  r = await call("POST", "/transactions", { token, body: { name: "Sales", amount: 25000, type: "income", category: "Sales", payment: "Cash", date: today } });
  check("create income (201)", r.status === 201 && r.data.amount === 25000 && r.data.date === today, r);
  const txId = r.data.id;
  r = await call("POST", "/transactions", { token, body: { name: "Stock", amount: "8500.50", type: "expense", category: "Inventory", payment: "Bank", date: today } });
  check("amount string coerced + decimals kept", r.status === 201 && r.data.amount === 8500.5, r);
  for (const [label, body] of [
    ["negative amount", { name: "x", amount: -5, type: "income", category: "c", payment: "Cash", date: today }],
    ["zero amount", { name: "x", amount: 0, type: "income", category: "c", payment: "Cash", date: today }],
    ["bad type", { name: "x", amount: 5, type: "gift", category: "c", payment: "Cash", date: today }],
    ["Credit payment from client", { name: "x", amount: 5, type: "income", category: "c", payment: "Credit", date: today }],
    ["bad date", { name: "x", amount: 5, type: "income", category: "c", payment: "Cash", date: "2026-02-31" }],
    ["missing name", { amount: 5, type: "income", category: "c", payment: "Cash", date: today }],
  ]) {
    r = await call("POST", "/transactions", { token, body });
    check(`reject ${label} (400)`, r.status === 400, r);
  }
  r = await call("POST", "/transactions", { token, body: { name: "<img src=x onerror=alert(1)>", amount: 1, type: "expense", category: "Other", payment: "Cash", date: today } });
  check("SQL/HTML-ish text stored as plain data", r.status === 201 && r.data.name.startsWith("<img"), r);
  r = await call("DELETE", `/transactions/${txId}`, { token });
  check("delete transaction", r.status === 200, r);
  r = await call("DELETE", `/transactions/${txId}`, { token });
  check("delete again (404)", r.status === 404, r);

  console.log("Budgets");
  r = await call("POST", "/budgets", { token, body: { category: "Food", limit: 5000 } });
  check("add budget", r.status === 201 && r.data.budgets.length === 5, r);
  r = await call("POST", "/budgets", { token, body: { category: "Food", limit: 7000 } });
  const food = r.data.budgets.find((b) => b.category === "Food");
  check("upsert updates limit, no duplicate", r.data.budgets.length === 5 && food.limit === 7000, r.data);
  r = await call("DELETE", `/budgets/${food.id}`, { token });
  check("delete budget", r.status === 200, r);

  console.log("Udhaar");
  r = await call("POST", "/debts", { token, body: { name: "Ali", phone: "0300", amount: 10000, due: today, date: today } });
  check("create udhaar (201)", r.status === 201 && r.data.originalAmount === 10000 && r.data.paidAmount === 0, r);
  const debtId = r.data.id;
  r = await call("GET", "/data", { token });
  const credit = r.data.transactions.find((t) => t.debtId === debtId);
  check("credit sale recorded once as income", credit && credit.payment === "Credit" && credit.type === "income" && credit.amount === 10000, credit);
  r = await call("DELETE", `/transactions/${credit.id}`, { token });
  check("can't delete linked credit sale (400)", r.status === 400, r);
  r = await call("POST", `/debts/${debtId}/payments`, { token, body: { amount: 4000, method: "JazzCash", date: today } });
  check("partial payment (201)", r.status === 201 && r.data.amount === 4000, r);
  r = await call("POST", `/debts/${debtId}/payments`, { token, body: { amount: 6000.01, method: "Cash" } });
  check("overpayment rejected (400)", r.status === 400, r);
  r = await call("POST", `/debts/${debtId}/payments`, { token, body: { amount: 100, method: "Credit" } });
  check("invalid method rejected (400)", r.status === 400, r);
  r = await call("POST", `/debts/999999/payments`, { token, body: { amount: 1, method: "Cash" } });
  check("unknown debt (404)", r.status === 404, r);
  r = await call("POST", `/debts/${debtId}/payments`, { token, body: { amount: 6000, method: "Cash" } });
  check("final payment (201)", r.status === 201, r);
  r = await call("GET", "/data", { token });
  const d = r.data.debts.find((x) => x.id === debtId);
  check("debt fully paid, 2 payments", d.paidAmount === 10000 && d.payments.length === 2, d);
  r = await call("POST", `/debts/${debtId}/payments`, { token, body: { amount: 1, method: "Cash" } });
  check("payment on settled debt rejected (400)", r.status === 400, r);

  console.log("Settings");
  r = await call("PUT", "/settings", { token, body: { name: "New Name", budget: 90000, openingCash: 1000, openingBank: 2000 } });
  check("update settings", r.status === 200 && r.data.name === "New Name" && r.data.budget === 90000 && r.data.openingBank === 2000, r);
  r = await call("PUT", "/settings", { token, body: { name: "x", budget: -1, openingCash: 0, openingBank: 0 } });
  check("negative budget rejected (400)", r.status === 400, r);

  console.log("Tenant isolation");
  r = await call("POST", "/auth/register", { body: { name: "Other", email: email2, password: "secret123" } });
  const token2 = r.data.token;
  r = await call("GET", "/data", { token: token2 });
  check("other user sees none of my data", r.data.transactions.length === 0 && r.data.debts.length === 0, r.data);
  r = await call("DELETE", `/transactions/${credit.id}`, { token: token2 });
  check("can't delete other user's transaction (404)", r.status === 404, r);
  r = await call("POST", `/debts/${debtId}/payments`, { token: token2, body: { amount: 1, method: "Cash" } });
  check("can't pay other user's udhaar (404)", r.status === 404, r);

  console.log("Demo data + AI");
  r = await call("POST", "/demo/seed", { token: token2 });
  check("seed demo data", r.status === 200, r);
  r = await call("POST", "/demo/seed", { token: token2 });
  check("seed twice rejected (409)", r.status === 409, r);
  r = await call("GET", "/data", { token: token2 });
  check("demo data present", r.data.transactions.length > 50 && r.data.debts.length === 3, { tx: r.data.transactions.length, debts: r.data.debts.length });
  r = await call("POST", "/ai/chat", { token: token2, body: { message: "Kitna udhaar baqi hai?" } });
  check("chat answers", r.status === 200 && typeof r.data.reply === "string" && r.data.reply.length > 0, r);
  console.log("       chat source:", r.data && r.data.source, "|", r.data && r.data.reply);
  r = await call("POST", "/ai/chat", { token: token2, body: { message: "" } });
  check("empty chat message rejected (400)", r.status === 400, r);
  r = await call("POST", "/ai/insights", { token: token2 });
  check("insights", r.status === 200 && Array.isArray(r.data.alerts) && r.data.alerts.length > 0, r);
  console.log("       forecast:", r.data.forecastNextMonth, "| alerts:", r.data.alerts.length);
  r = await call("GET", "/nope", { token });
  check("unknown route (404)", r.status === 404, r);
  r = await call("DELETE", "/auth/login", { token });
  check("wrong method (405)", r.status === 405, r);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
