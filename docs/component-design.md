# Component design

## System scope

The system supports a gym. Prospective members create an account and submit a
monthly, quarterly, or annual membership application. Staff review applications.
Fees, renewals, digital cards, notifications, and reporting are outside this
starter slice and need to be completed by the team.

## Components and interfaces

| Component | Responsibility | Provides | Requires | Owner |
| --- | --- | --- | --- | --- |
| Authentication and Roles | Sign up/sign in; return verified profile; authorize staff routes | Auth UI; `GET /api/auth/me`; `GET /api/auth/staff` | Supabase Auth; `profiles`; caller JWT | You |
| Member Registration | Submit and list member applications; members see their own, staff/admin see all | `POST /api/members`; `GET /api/members` | Authentication; Supabase RLS | You |
| Approval Workflow | Review applications and record approval decisions | `PATCH /api/approvals/{applicationId}/review` | Staff role; membership application | Dagmawit |
| Membership Plans and Fees | Maintain gym plans and fee schedules | `GET /api/plans`; staff plan-management endpoints | Staff role; Supabase database | Dagmawit |
| Payment Adapter | Record a sandbox/mock payment result | `POST /api/payments` | Authenticated member; approved plan/application | Edeny |
| Notifications | Send and record application/payment/renewal notices | Notification service interface | Approval/payment events; email or in-app adapter | Hanif |
| Reports | Filter membership and fee records and export | `GET /api/reports/memberships` | Staff role; application/payment data | Hanif |
| Digital Member Card | Generate a member ID card and QR after approval | `GET /api/members/{memberId}/card` | Approved membership; QR library | Edeny |

## Composition and integration

The React client calls a Node.js modular-monolith API over HTTP. API requests
carry a Supabase Auth access token; the API verifies it and reads the caller's
role. Supabase Row Level Security is an additional database boundary. The API
does not use a service-role key. The intended notification integration is
event-driven: the approval/payment components publish documented events and
the notification component handles them. Component owners must agree on exact
payloads and failure behavior before implementing the integration.

## Reuse

Supabase Auth/Postgres are reused for managed authentication and relational
storage. React, Express, and `@supabase/supabase-js` are reused libraries; cite
versions and selection rationale in the final report.

## Packaging and testing

TODO: Explain container images, Docker Compose, unit tests, and the integration
or contract test.

