class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

// ---- validation helpers (throw 400 on bad input) ----
const bad = (msg) => new HttpError(400, msg);

function str(v, field, { min = 1, max = 200, optional = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (optional) return "";
    throw bad(`${field} is required.`);
  }
  if (typeof v !== "string") throw bad(`${field} must be text.`);
  const s = v.trim();
  if (s.length < min) throw bad(`${field} is required.`);
  if (s.length > max) throw bad(`${field} must be at most ${max} characters.`);
  return s;
}

function amount(v, field, { min = 0.01, allowZero = false } = {}) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw bad(`${field} must be a number.`);
  if (n > 999999999999) throw bad(`${field} is too large.`);
  if (allowZero ? n < 0 : n < min) throw bad(allowZero ? `${field} cannot be negative.` : `${field} must be greater than zero.`);
  return Math.round(n * 100) / 100;
}

function oneOf(v, field, allowed) {
  if (!allowed.includes(v)) throw bad(`${field} must be one of: ${allowed.join(", ")}.`);
  return v;
}

function dateStr(v, field) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`${field} must be a date (YYYY-MM-DD).`);
  const d = new Date(v + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad(`${field} is not a valid date.`);
  return v;
}

function intId(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) throw new HttpError(404, "Not found.");
  return n;
}

// Today's date in the business timezone (default Pakistan) as YYYY-MM-DD.
function todayStr() {
  const tz = process.env.APP_TIMEZONE || "Asia/Karachi";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

module.exports = { HttpError, send, str, amount, oneOf, dateStr, intId, todayStr };
