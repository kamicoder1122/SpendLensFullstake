// Single serverless function that serves the whole REST API under /api/*.
const { routes, requireUser } = require("../lib/routes");
const { HttpError, send } = require("../lib/http");

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = "/" + url.pathname.replace(/^\/api\/?/, "").replace(/\/+$/, "");

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      return res.end();
    }

    let matched = false;
    for (const r of routes) {
      const m = path.match(r.re);
      if (!m) continue;
      matched = true;
      if (r.method !== req.method) continue;

      const ctx = { req, params: m.slice(1), body: {}, userId: null };
      if (r.auth) ctx.userId = requireUser(req);
      if (req.method === "POST" || req.method === "PUT") {
        let b = req.body;
        if (typeof b === "string") {
          try { b = JSON.parse(b); } catch { throw new HttpError(400, "Invalid JSON body."); }
        }
        if (b !== undefined && (b === null || typeof b !== "object" || Array.isArray(b))) throw new HttpError(400, "Body must be a JSON object.");
        ctx.body = b || {};
      }
      const out = await r.handler(ctx);
      if (out && out.status && out.body !== undefined) return send(res, out.status, out.body);
      return send(res, 200, out);
    }
    throw new HttpError(matched ? 405 : 404, matched ? "Method not allowed." : "Not found.");
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    return send(res, 500, { error: "Something went wrong on the server." });
  }
};
