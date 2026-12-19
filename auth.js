const jwt = require("jsonwebtoken");
const { HttpError } = require("./http");

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) {
    throw new HttpError(500, "Server is missing JWT_SECRET (use a random string of 32+ characters).");
  }
  return s;
}

function signToken(userId) {
  return jwt.sign({ sub: String(userId) }, secret(), { expiresIn: "7d" });
}

// Returns the authenticated user id or throws 401.
function requireUser(req) {
  const header = req.headers["authorization"] || "";
  const m = header.match(/^Bearer (.+)$/i);
  if (!m) throw new HttpError(401, "Please sign in.");
  try {
    const payload = jwt.verify(m[1], secret());
    const id = Number(payload.sub);
    if (!Number.isInteger(id)) throw new Error("bad sub");
    return id;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(401, "Session expired. Please sign in again.");
  }
}

module.exports = { signToken, requireUser };
