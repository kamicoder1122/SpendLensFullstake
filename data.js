const { query } = require("./db");

// Everything the frontend needs, in the exact shape it already uses.
async function loadAll(userId) {
  const [s, t, b, d, p] = await Promise.all([
    query("select business_name, monthly_budget, opening_cash, opening_bank from settings where user_id=$1", [userId]),
    query(
      `select id, name, amount, type, category, payment, date, debt_id as "debtId"
       from transactions where user_id=$1 order by date desc, id desc limit 5000`,
      [userId]
    ),
    query(`select id, category, monthly_limit as "limit" from budgets where user_id=$1 order by id`, [userId]),
    query(
      `select id, name, phone, original_amount as "originalAmount", paid_amount as "paidAmount", due_date as due
       from debts where user_id=$1 order by id desc`,
      [userId]
    ),
    query(
      `select id, debt_id as "debtId", amount, method, date from debt_payments where user_id=$1 order by date, id`,
      [userId]
    ),
  ]);
  const st = s.rows[0] || { business_name: "My Business", monthly_budget: 50000, opening_cash: 0, opening_bank: 0 };
  const byDebt = {};
  p.rows.forEach((x) => (byDebt[x.debtId] = byDebt[x.debtId] || []).push(x));
  return {
    settings: {
      name: st.business_name,
      budget: st.monthly_budget,
      openingCash: st.opening_cash,
      openingBank: st.opening_bank,
    },
    transactions: t.rows,
    budgets: b.rows,
    debts: d.rows.map((x) => ({ ...x, payments: byDebt[x.id] || [] })),
  };
}

module.exports = { loadAll };
