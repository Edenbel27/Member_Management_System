# Team TODO checklist

Assign one owner to each component. Each owner should implement, test, document,
and explain their work. Mark an item complete only after review.

## Planning and design

- [x] Use a generic gym as the example organization.
- [x] Choose GitHub and Trello.
- [ ] Create the GitHub repository and Trello board; save links/screenshots as evidence.
- [ ] In Trello, use To do / Doing / Review / Done; assign an owner per card and
      attach meeting notes or design links for the final tool evidence.
- [ ] Agree on gym membership rules, pricing, and status transitions with the team.
- [ ] Create Figma wireframes for member and staff flows.
- [ ] Draw the UML component diagram and at least four required workflows if the
      team chooses Visio.
- [ ] Define provided/required interfaces and update `component-design.md`.
- [ ] Complete the OpenAPI contract in `openapi.yaml`.

## Components

- [x] Authentication and roles: Supabase signup/sign-in, member default role, and
      API-verified staff/admin role guard. Promote staff manually in Supabase SQL.
- [x] Member registration: submit and view a gym membership application.
- [ ] Approval workflow: approve, reject, or return an application; track status.
- [ ] Membership plans and fees: define plans, amounts, due dates, and renewal.
- [ ] Payment adapter: record sandbox/mock payment outcomes only.
- [ ] Digital member card: generate a member ID and QR code after approval.
- [ ] Notifications: approval/payment messages and renewal reminders.
- [ ] Reports: filter member/fee data and export PDF or Excel.

## Quality and delivery

- [x] Add initial account/application tables, constraints, and Row Level Security.
- [ ] Test Supabase email confirmation and RLS using separate member and staff test accounts.
- [ ] Add unit tests for each component.
- [ ] Add at least one integration or contract test between components.
- [ ] Add Docker Compose packaging and verify a clean start from the README.
- [ ] Add GitHub Actions to build and test on pushes and pull requests.
- [ ] Write the 8–12 page report and cite reused components, tools, data, and AI use.
- [ ] Rehearse a 15-minute presentation with a live demo.