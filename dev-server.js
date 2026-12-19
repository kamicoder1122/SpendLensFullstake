// Local dev server (no Vercel CLI needed): serves /public and routes /api/* to the same handler Vercel runs.
// Usage: DATABASE_URL=... JWT_SECRET=... node scripts/dev-server.js   (PORT defaults to 3000)
const http = require("http");
const fs = require("fs");
const path = require("path");
const handler = require("../api/[...path].js");

const PUBLIC = path.join(__dirname, "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

http.createServer((req, res) => {
  if (req.url.startsWith("/api/") || req.url === "/api") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString();
      if (raw && (req.headers["content-type"] || "").includes("json")) {
        try { req.body = JSON.parse(raw); } catch { req.body = raw; }
      }
      handler(req, res);
    });
    return;
  }
  let file = path.join(PUBLIC, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, "index.html");
  res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
  fs.createReadStream(file).pipe(res);
}).listen(process.env.PORT || 3000, () => console.log("SpendLens running on http://localhost:" + (process.env.PORT || 3000)));
