# Component design

## System scope

The P6 Member Management System digitizes the full gym membership lifecycle:
account signup/sign-in with role-based access, membership application submission,
staff approval/rejection/change requests, plan and fee schedule management,
sandbox fee payments, digital member ID cards with QR codes, event-driven
notifications and renewal reminders, and filtered membership/fee reports with
PDF and Excel exports.

## Components and interfaces

| Component | Responsibility | Provides | Requires |
| --- | --- | --- | --- |
| Authentication and Roles | Sign up/sign in; return verified profile; enforce member/staff/admin guards | Auth UI; `GET /api/auth/me`; `GET /api/auth/staff` | Supabase Auth; `profiles`; caller JWT |
| Member Registration | Submit and list member applications with plan fee preview; RLS scopes visibility | Member portal UI; `POST /api/members`; `GET /api/members` | Authentication; Supabase RLS; Plans API |
| Approval Workflow | Review applications; manage renew/suspend/reactivate/exit lifecycle; audit history; publish domain events | Staff review UI; `GET /api/approvals/pending`; `PATCH /api/approvals/{applicationId}/review`; `GET /api/approvals/memberships`; `/renew`, `/suspend`, `/reactivate`, `/exit`, `/history` | Staff role; Membership Plans; Supabase RLS |
| Membership Plans and Fees | Maintain gym plans, fee schedules, grace periods, and UTC due-date quotes | Plans admin UI; `GET /api/plans`; `GET /api/plans/{planId}`; `GET /api/plans/{planId}/fee-quote`; `POST/PATCH/DELETE /api/plans` | Staff role for writes; Supabase database |
| Payment Adapter | Uniform Adapter-pattern charge/refund interface for sandbox providers (`mock`, `chapa_sandbox`, `telebirr_sandbox`, `stripe_test`) | Payments UI; `POST /api/payments`; `GET /api/payments`; `GET /api/payments/{paymentId}`; `POST /api/payments/{paymentId}/refund` | Authenticated user; active/expired membership; emits `MembershipFeePaid` |
| Digital Member Card | Issue unique card number + privacy-safe QR token and render PNG/SVG QR | Member Card UI; `GET /api/members/{memberId}/card` (`?format=svg`) | Active/approved membership; `qrcode` library |
| Notifications & Scheduler | Handle domain events, send sandbox `in_app`/`email`/`sms` notices, mark read, and run renewal reminders (manual or scheduled) | Notifications UI; `GET /api/notifications`; `GET /api/notifications/event-log`; `PATCH /api/notifications/{id}/read`; `POST /api/notifications/send`; `POST /api/notifications/renewal-reminders`; `createRenewalReminderScheduler` | `approvalEventBus`; memberships & notifications tables |
| Reports | Aggregate membership & fee KPIs, apply filters, and export JSON, PDF, or Excel (`.xlsx`) | Overview/Reports UI; `GET /api/reports/summary`; `GET /api/reports/memberships?format=json\|pdf\|xlsx` | Staff role; memberships, applications, payments; `pdfkit`; `exceljs` |

## Architecture diagram

```mermaid
flowchart LR
  UI["React Client (Vite)"] -->|HTTP + Bearer JWT| API["Node.js / Express Modular Monolith"]

  subgraph API
    AUTH["Auth & Roles"]
    MEM["Member Registration"]
    PLAN["Plans & Fees"]
    APP["Approval Workflow"]
    PAY["Payment Adapter (Sandbox)"]
    CARD["Digital Member Card (QR)"]
    NOTIF["Notifications & Scheduler"]
    REP["Reports (PDF / Excel)"]
    BUS(("approvalEventBus\n(in-process pub/sub)"))
  end

  AUTH --> SUPA[("Supabase Auth & Postgres\n(RLS enabled)")]
  MEM --> AUTH
  PLAN --> AUTH
  APP --> PLAN
  APP -->|publish lifecycle events| BUS
  PAY --> AUTH
  PAY -->|publish MembershipFeePaid| BUS
  BUS -->|subscribe| NOTIF
  CARD --> AUTH
  NOTIF --> AUTH
  REP --> AUTH
```

## Composition and integration

- **Composition style:** Hybrid **modular monolith** combining *hierarchical* composition (Express API composes domain route/service modules over shared auth and Supabase middleware) with *event-driven* composition for cross-cutting notifications.
- **Integration pattern:**
  - *Direct REST/HTTP* between the React client and API modules using Bearer JWTs (verified by Supabase Auth and constrained by Postgres Row Level Security).
  - *Loose coupling (pub/sub)* between Approvals/Payments and Notifications via `approvalEventBus` (`server/src/modules/approvals/approval.events.js`). Standardized versioned event envelopes isolate handler failures via `Promise.allSettled` so a notification failure never rolls back an approval or payment.
- **Security boundary:** The API deliberately does **not** use a Supabase service-role key; every database query executes with the caller's JWT under RLS.

## Reuse and selection rationale

| Reused component | Role | Selection rationale |
| --- | --- | --- |
| Supabase Auth & Postgres | Managed auth, JWTs, Postgres DB, RLS | Eliminates custom password/session storage and provides defense-in-depth RLS boundaries. |
| React 18 & Vite 6 | SPA UI and fast dev/build tooling | Widely supported component model matching the course stack with small container builds. |
| Express 4 | REST API framework | Minimal, modular router architecture ideal for a Node.js modular monolith. |
| `qrcode` | QR code PNG Data URL and SVG generation | Pure-JS, zero native bindings, small footprint, 0 audit vulnerabilities. |
| `pdfkit` | Server-side PDF report generation | Stream-based Node PDF creation without requiring headless Chrome in containers. |
| `exceljs` | Multi-sheet `.xlsx` report generation | Produces native styled Excel workbooks (*Summary*, *Memberships*, *Payments*). *Trade-off:* carries 3 legacy transitive `npm audit` warnings. |
| `node:test` & `node:assert/strict` | Unit and HTTP integration tests | Built into Node 22 — zero extra test dependencies and fast CI execution. |

## Packaging and testing

- **Container packaging:** Separate `Dockerfile`s for `server/` (port `4000`, Node 22 Alpine) and `client/` (port `5173`, Node 22 Alpine). `docker-compose.yml` starts `server` with a `/health` check and starts `client` once `server` is healthy (`condition: service_healthy`).
- **Automated tests:** Located in `server/test/`:
  - `health.test.js` — API health endpoint check.
  - `auth-members.test.js` — JWT verification, role guards, and member application routes.
  - `approvals-plans.test.js` — Plan CRUD/validation/fee quotes, approval & lifecycle state machine, optimistic concurrency, audit history, and event envelopes.
  - `payments-card.test.js` — Sandbox adapter contract, idempotency, authoritative fee lookup, refunds, `MembershipFeePaid` event, and QR card generation/access control.
  - `notifications-reports.test.js` — Notification validation, event-bus delivery, renewal reminder detection, KPI aggregation, and real `%PDF-` / `.xlsx` (`PK`) binary export checks.
  - `reminder-scheduler.test.js` — Interval scheduler lifecycle, overlap protection, and error isolation.
- **CI:** `.github/workflows/ci.yml` builds `client` and runs `npm test` in `server` on every push and pull request.
