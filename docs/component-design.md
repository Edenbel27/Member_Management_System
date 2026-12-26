# Component design

## System scope

The system supports a gym. Prospective members create an account and submit a
monthly, quarterly, or annual membership application. Staff review applications.
Fees, renewals, digital cards, notifications, and reporting are outside this
starter slice and need to be completed by the team.

## Components and interfaces

| Component | Responsibility | Provides | Requires | Owner |
| --- | --- | --- | --- | --- |
| Authentication and Roles | Sign up/sign in; return verified profile; authorize staff routes | Auth UI; `GET /api/auth/me`; `GET /api/auth/staff` | Supabase Auth; `profiles`; caller JWT | TODO |
| Member Registration | Submit and list the signed-in user's applications | `POST /api/members`; `GET /api/members` | Authentication; Supabase RLS | TODO |
| Approval Workflow | TODO | TODO | TODO | TODO |
| Membership Plans and Fees | TODO | TODO | TODO | TODO |
| Payment Adapter | TODO | TODO | TODO | TODO |
| Notifications | TODO | TODO | TODO | TODO |
| Reports | TODO | TODO | TODO | TODO |
| Digital Member Card | TODO | TODO | TODO | TODO |

## Composition and integration

The React client calls a Node.js modular-monolith API over HTTP. API requests
carry a Supabase Auth access token; the API verifies it and reads the caller's
role. Supabase Row Level Security is an additional database boundary. The API
does not use a service-role key. The team still needs to decide how event-driven
integration will connect the approval and notification modules.

## Reuse

Supabase Auth/Postgres are reused for managed authentication and relational
storage. React, Express, and `@supabase/supabase-js` are reused libraries; cite
versions and selection rationale in the final report.

## Packaging and testing

TODO: Explain container images, Docker Compose, unit tests, and the integration
or contract test.

