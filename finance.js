// Server-side financial analysis. Mirrors the frontend's logic so AI answers
// and the dashboard always agree.
const { todayStr } = require("./http");

const sum = (arr, f) => arr.reduce((s, x) => s + Number(f(x) || 0), 0);
const money = (n) => "Rs. " + Math.round(n).toLocaleString("en-PK");

function summarize(data) {
  const { transactions: tx, debts, budgets, settings } = data;
  const month = todayStr().slice(0, 7);
  const inMonth = tx.filter((t) => t.date.startsWith(month));
  const income = sum(tx.filter((t) => t.type === "income"), (t) => t.amount);
  const expense = sum(tx.filter((t) => t.type === "expense"), (t) => t.amount);
  const monthIncome = sum(inMonth.filter((t) => t.type === "income"), (t) => t.amount);
  const monthExpense = sum(inMonth.filter((t) => t.type === "expense"), (t) => t.amount);

  let cash = settings.openingCash, bank = settings.openingBank;
  tx.forEach((t) => {
    if (t.payment === "Credit") return;
    const v = t.type === "income" ? t.amount : -t.amount;
    if (t.payment === "Cash") cash += v; else bank += v;
  });
  debts.forEach((d) => d.payments.forEach((p) => { if (p.method === "Cash") cash += p.amount; else bank += p.amount; }));

  const remaining = (d) => Math.max(0, d.originalAmount - d.paidAmount);
  const today = todayStr();
  const outstanding = sum(debts, remaining);
  const overdue = sum(debts.filter((d) => remaining(d) > 0 && d.due < today), remaining);

  const expenseByCategory = {};
  tx.filter((t) => t.type === "expense").forEach((t) => (expenseByCategory[t.category] = (expenseByCategory[t.category] || 0) + t.amount));
  const monthExpenseByCategory = {};
  inMonth.filter((t) => t.type === "expense").forEach((t) => (monthExpenseByCategory[t.category] = (monthExpenseByCategory[t.category] || 0) + t.amount));

  const budgetStatus = budgets.map((b) => {
    const spent = monthExpenseByCategory[b.category] || 0;
    return { category: b.category, limit: b.limit, spent, percent: Math.round((spent / b.limit) * 100) };
  });

  const monthly = {};
  tx.forEach((t) => {
    const k = t.date.slice(0, 7);
    monthly[k] = monthly[k] || { income: 0, expense: 0 };
    monthly[k][t.type] += t.amount;
  });
  const months = Object.keys(monthly).sort().slice(-6).map((k) => ({ month: k, income: monthly[k].income, expense: monthly[k].expense, profit: monthly[k].income - monthly[k].expense }));

  return {
    businessName: settings.name,
    currency: "PKR",
    today,
    totals: { income, expense, profit: income - expense },
    thisMonth: { income: monthIncome, expense: monthExpense, profit: monthIncome - monthExpense, budget: settings.budget, budgetUsedPercent: settings.budget ? Math.round((monthExpense / settings.budget) * 100) : 0 },
    balances: { cash, bank, total: cash + bank },
    udhaar: { outstanding, overdue, customers: debts.length, topDebtors: debts.filter((d) => remaining(d) > 0).sort((a, b) => remaining(b) - remaining(a)).slice(0, 5).map((d) => ({ name: d.name, remaining: remaining(d), due: d.due })) },
    expenseByCategory,
    budgetStatus,
    months,
    transactionCount: tx.length,
    recentTransactions: tx.slice(0, 15).map((t) => ({ date: t.date, name: t.name, type: t.type, category: t.category, amount: t.amount })),
  };
}

// Weighted-average forecast of next month's net result (same method as the Reports page).
function forecast(s) {
  const results = s.months.map((m) => m.profit);
  if (results.length < 2) return null;
  const recent = results.slice(-3);
  const w = recent.map((_, i) => i + 1);
  return recent.reduce((a, v, i) => a + v * w[i], 0) / w.reduce((a, b) => a + b, 0);
}

function ruleInsights(s) {
  const alerts = [];
  if (s.totals.profit < 0) alerts.push("Your expenses exceed your recorded income.");
  const top = Object.entries(s.expenseByCategory).sort((a, b) => b[1] - a[1])[0];
  if (top) alerts.push(`Largest recorded expense category: ${top[0]} (${money(top[1])}).`);
  s.budgetStatus.forEach((b) => {
    if (b.spent > b.limit) alerts.push(`${b.category} budget exceeded by ${money(b.spent - b.limit)}.`);
    else if (b.spent >= b.limit * 0.8) alerts.push(`${b.category} budget is nearly used (${b.percent}%).`);
  });
  if (s.thisMonth.budget && s.thisMonth.budgetUsedPercent >= 80) alerts.push(`Monthly spending has reached ${s.thisMonth.budgetUsedPercent}% of your overall budget.`);
  if (s.udhaar.overdue > 0) alerts.push(`${money(s.udhaar.overdue)} of udhaar is overdue. Send reminders to those customers.`);
  if (!alerts.length) alerts.push("No major issues detected in your recorded data.");
  return alerts;
}

// Roman-Urdu / English keyword answers, used when no AI key is configured or the AI call fails.
function ruleAnswer(q, s) {
  const t = q.toLowerCase();
  if (/udhaar|debt|credit|customer/.test(t)) return `Aap ke business ka total outstanding udhaar ${money(s.udhaar.outstanding)} hai (overdue: ${money(s.udhaar.overdue)}). Total customers: ${s.udhaar.customers}.`;
  if (/expense|kharcha|spent|spending/.test(t)) return `Total recorded expenses ${money(s.totals.expense)} hain. Is month expenses ${money(s.thisMonth.expense)} hain.`;
  if (/income|sale|sales|kamai/.test(t)) return `Total recorded income ${money(s.totals.income)} hai. Is month income ${money(s.thisMonth.income)} hai.`;
  if (/profit|loss|munafa|nuksan/.test(t)) return `Aap ka total net profit/loss ${money(s.totals.profit)} hai. Is month ka result ${money(s.thisMonth.profit)} hai.`;
  if (/save|saving|cost|bachat/.test(t)) {
    const top = Object.entries(s.expenseByCategory).sort((a, b) => b[1] - a[1])[0];
    return `Cost saving tip: ${top ? `sab se zyada kharcha ${top[0]} par hua hai (${money(top[1])}), pehle usay compare karein. ` : ""}Inventory, transport aur utility expenses ko regularly review karein.`;
  }
  if (/cash|balance|paisa/.test(t)) return `Aap ka total available balance ${money(s.balances.total)} hai (Cash: ${money(s.balances.cash)}, Bank/Digital: ${money(s.balances.bank)}).`;
  if (/hello|salam|hi\b|assalam/.test(t)) return "Wa Alaikum Assalam! Main aap ka finance assistant hoon. Aap profit, income, expenses ya udhaar ke baare mein pooch sakte hain.";
  return `Aap ke recorded data ke mutabiq income ${money(s.totals.income)}, expenses ${money(s.totals.expense)}, aur net result ${money(s.totals.profit)} hai. Zyada specific sawal poochain, jaise "Is month ka profit kitna hai?"`;
}

module.exports = { summarize, forecast, ruleInsights, ruleAnswer, money };
