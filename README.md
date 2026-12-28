# P6 Member Management System

SWEG5107 (Software Component Design) group project implementing a full gym membership lifecycle:
registration, plan & fee management, approval/renewal/suspension/exit workflows, sandbox payments,
digital member ID cards with QR codes, event-driven notifications & renewal reminders, and
filtered PDF/Excel reporting.

## Architecture

- `client/`: React + Vite UI with separate **Member portal** and **Gym administration** views.
- `server/`: Node.js (Express) modular-monolith API organized into domain components:
  - `modules/auth/` — JWT verification and role guards (`member`, `staff`, `admin`)
  - `modules/members/` — Member application submission and digital QR member card (`member-card.service.js`)
  - `modules/plans/` — Membership plans, fees, grace periods, and UTC fee quotes
  - `modules/approvals/` — Approval review, membership lifecycle transitions, audit history, and `approvalEventBus`
  - `modules/payments/` — Sandbox Payment Adapter (`mock`, `chapa_sandbox`, `telebirr_sandbox`, `stripe_test`)
  - `modules/notifications/` — Event-driven notices, renewal reminders, and optional interval scheduler
  - `modules/reports/` — Dashboard KPIs and JSON/PDF/Excel (`.xlsx`) exports
- `database/schema.sql`: Idempotent Supabase Postgres schema with constraints, triggers, seed plans, and Row Level Security.
- `docs/`: `component-design.md`, `openapi.yaml`, and `team-ownership.md`.
- `docker-compose.yml`: Runs `server` (with `/health` check on port `4000`) and `client` (port `5173`) together.

## Quick Start

1. Install Docker Desktop and Node.js 22+.
2. Create a Supabase project.
3. Open **Supabase SQL Editor**, paste the entire `database/schema.sql`, and click **Run** (safe and idempotent).
4. Copy `.env.example` to `.env` and fill in `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
5. From the project root, run:

   ```powershell
   docker compose up --build
   ```

6. Open `http://localhost:5173` for the React app and `http://localhost:4000/health` for the API health check.

Sign-up creates `member` accounts only. To test staff/admin features, create a separate account and promote it manually in the Supabase SQL Editor using the query at the bottom of the first section of `database/schema.sql`. Use synthetic data only.

### Optional: Automatic renewal reminder scheduler

Because this API deliberately avoids a Supabase service-role key, automatic background renewal reminders are disabled by default. To enable them, set these in `.env`:

```text
REMINDER_SCHEDULER_ENABLED=true
REMINDER_INTERVAL_MS=86400000
REMINDER_DAYS_AHEAD=7
REMINDER_CHANNEL=in_app
REMINDER_SERVICE_TOKEN=<staff_jwt>
```

Staff/admin users can also trigger reminders on demand from **Notifications → Run 7-day reminder check** or `POST /api/notifications/renewal-reminders`.

## Testing & Building

```powershell
# Run all server unit, integration, export, event-bus, and scheduler tests
npm --prefix server test

# Build the React production bundle
npm --prefix client run build
```

## Troubleshooting

- **`Failed to fetch` after signing in:** Verify the `server` container is running and healthy (`docker compose ps`, then open `http://localhost:4000/health`), and click **Retry connection**.
- **`Could not load plans/memberships/notifications`:** Re-run `database/schema.sql` in the Supabase SQL Editor so all tables (`membership_plans`, `memberships`, `membership_status_history`, `payments`, `member_cards`, `notifications`) and RLS policies exist.
- **Docker `read-only file system` / `metadata.db` error:** Check free disk space on `C:`, quit Docker Desktop, run `wsl --shutdown`, restart Docker Desktop, and run `docker compose up`.

## Team workflow

- See `docs/team-ownership.md` for integration rules (task assignments are tracked on Trello).
- See `docs/component-design.md` for interfaces, composition style, reuse rationale, and architecture diagram.
- See `docs/openapi.yaml` for the full REST API contract.
- Document reused libraries, tools, datasets, and AI assistance in the final report.
