// Loads ~6 months of realistic sample data so charts and the forecast have something to show.
const { todayStr } = require("./http");

function ymd(y, m, d) {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

async function seedDemo(c, userId) {
  const [ty, tm, td] = todayStr().split("-").map(Number);
  const rows = []; // [name, amount, type, category, payment, date]
  for (let i = 5; i >= 0; i--) {
    let y = ty, m = tm - i;
    while (m < 1) { m += 12; y -= 1; }
    const isCurrent = i === 0;
    const last = isCurrent ? Math.max(1, td) : 28;
    const day = (d) => ymd(y, m, Math.min(d, last));
    const grow = 1 + (5 - i) * 0.05; // gentle upward trend
    rows.push(["Weekly shop sales", Math.round(40000 * grow), "income", "Sales", "Cash", day(7)]);
    rows.push(["Weekly shop sales", Math.round(38000 * grow), "income", "Sales", "Cash", day(14)]);
    rows.push(["Online orders (JazzCash)", Math.round(21000 * grow), "income", "Sales", "JazzCash", day(18)]);
    rows.push(["Card and bank transfer sales", Math.round(42000 * grow), "income", "Sales", "Bank", day(21)]);
    rows.push(["Wholesale customer payment", Math.round(30000 * grow), "income", "Sales", "Bank", day(24)]);
    rows.push(["Stock purchase", 46000 + (i % 3) * 3500, "expense", "Inventory", "Bank", day(3)]);
    rows.push(["Fuel and delivery", 7800 + (i % 2) * 1200, "expense", "Transport", "Cash", day(10)]);
    rows.push(["Electricity and internet", 9200 + (i % 4) * 600, "expense", "Bills", "Easypaisa", day(12)]);
    rows.push(["Shop rent", 12000, "expense", "Rent", "Bank", day(1)]);
    rows.push(["Staff salary", 28000, "expense", "Salary", "Cash", day(28)]);
  }
  for (const r of rows) {
    await c.query(
      `insert into transactions(user_id,name,amount,type,category,payment,date) values($1,$2,$3,$4,$5,$6,$7)`,
      [userId, ...r]
    );
  }

  const addMonths = (months, d) => {
    let y = ty, m = tm + months;
    while (m < 1) { m += 12; y -= 1; }
    while (m > 12) { m -= 12; y += 1; }
    return ymd(y, m, d);
  };
  const debts = [
    { name: "Ahmed Traders", phone: "0300-1234567", amt: 18000, due: addMonths(-1, 10), paid: [[8000, "Cash"]] },
    { name: "Fatima Store", phone: "0321-7654321", amt: 12500, due: addMonths(1, 5), paid: [] },
    { name: "Bilal Hardware", phone: "", amt: 9000, due: addMonths(0, Math.min(td + 5, 28)), paid: [[9000, "JazzCash"]] },
  ];
  for (const d of debts) {
    const paidTotal = d.paid.reduce((s, p) => s + p[0], 0);
    const id = (await c.query(
      `insert into debts(user_id,name,phone,original_amount,paid_amount,due_date) values($1,$2,$3,$4,$5,$6) returning id`,
      [userId, d.name, d.phone, d.amt, paidTotal, d.due]
    )).rows[0].id;
    await c.query(
      `insert into transactions(user_id,name,amount,type,category,payment,date,debt_id) values($1,$2,$3,'income','Sales','Credit',$4,$5)`,
      [userId, "Credit sale - " + d.name, d.amt, todayStr(), id]
    );
    for (const [a, method] of d.paid) {
      await c.query(`insert into debt_payments(debt_id,user_id,amount,method,date) values($1,$2,$3,$4,$5)`, [id, userId, a, method, todayStr()]);
    }
  }
  await c.query(
    `update settings set monthly_budget=130000, opening_cash=20000, opening_bank=50000 where user_id=$1`,
    [userId]
  );
}

module.exports = { seedDemo };
