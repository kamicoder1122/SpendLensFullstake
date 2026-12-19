# SpendLens – Full-Stack (Vercel + Postgres)

Frontend: `public/index.html` (your UI, now talking to a real API)
Backend: `api/[...path].js` → one serverless function serving the REST API, logic in `lib/`
Database: any Postgres (Neon recommended – free tier, works great with Vercel). Tables are created automatically on first request.

## Deploy in 5 minutes

1. **Database** – create a free project at https://neon.tech (or in Vercel: *Storage → Marketplace → Neon*). Copy the connection string (use the *pooled* one if offered).
2. **Push to GitHub** – put this folder in a repo.
3. **Vercel** → *Add New Project* → import the repo. Framework preset: **Other**. Leave build settings empty.
4. **Environment variables** (Project → Settings → Environment Variables):

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | your Postgres connection string |
   | `JWT_SECRET` | random 32+ chars (`openssl rand -hex 32`) |
   | `ANTHROPIC_API_KEY` | *(optional)* enables real AI chat + insights |

5. **Deploy.** Open the URL → *Create an account* → Settings → *Load Sample Data* for a ready-made demo.

CLI alternative: `npm i -g vercel && vercel` then add the env vars and `vercel --prod`.

Without `ANTHROPIC_API_KEY` the assistant/insights still work using built-in rule-based answers (English + Roman Urdu).

## Run locally

```bash
npm install
export DATABASE_URL="postgres://..." JWT_SECRET="any-long-random-string"
node scripts/dev-server.js        # http://localhost:3000   (or: vercel dev)
BASE_URL=http://localhost:3000 npm test   # 50 API checks; also works against your deployed URL
```

## API (all JSON, `Authorization: Bearer <token>` except auth/health)

| Method & path | What it does |
|---|---|
| `GET /api/health` | liveness + DB check |
| `POST /api/auth/register` `{name,email,password}` | create account → `{token,user}` |
| `POST /api/auth/login` `{email,password}` | sign in → `{token,user}` |
| `GET /api/auth/me` | current user |
| `GET /api/data` | everything for the UI: settings, transactions, budgets, udhaar + payments |
| `POST /api/transactions` / `DELETE /api/transactions/:id` | add / remove entry |
| `POST /api/budgets` (upsert by category) / `DELETE /api/budgets/:id` | budgets |
| `POST /api/debts` | new udhaar (also records the credit sale as income once) |
| `POST /api/debts/:id/payments` | collect payment (can't exceed remaining balance; atomic) |
| `PUT /api/settings` | business name, monthly budget, opening balances |
| `POST /api/ai/chat` `{message,history}` | AI assistant grounded in the user's own data |
| `POST /api/ai/insights` | alerts + forecast + AI summary |
| `POST /api/demo/seed` | load 6 months of sample data (empty accounts only) |

## Notes
- Passwords are bcrypt-hashed; sessions are 7-day JWTs. Every query is scoped to the signed-in user.
- Timezone for "today / this month" defaults to `Asia/Karachi` (override with `APP_TIMEZONE`).
- The old GitHub Pages workflow was removed – GitHub Pages can only host static files, so it can't run this backend.
