# Component handoff

The app currently implements member account registration, sign-in, role lookup,
and membership application submission. Other components are intentionally
unimplemented: their owners should implement and test them in their own branches.

| Owner | Component | Suggested files |
| --- | --- | --- |
| Eden B | Authentication, roles, member registration | `client/src/features/auth/`, `client/src/features/members/`, `server/src/modules/auth/`, `server/src/modules/members/`, `database/schema.sql` |
| Dagmawit | Approval workflow; membership plans and fees | `server/src/modules/approvals/`, `server/src/modules/plans/`, `database/schema.sql` |
| Eden y | Payment adapter; digital member card | `server/src/modules/payments/`, `server/src/modules/members/member-card.service.js`, `database/schema.sql` |
| Hanif | Notifications; reports | `server/src/modules/notifications/`, `server/src/modules/reports/`, `database/schema.sql` |

## Integration rules

- Coordinate schema edits before merging. Keep each change in a migration or
  clearly reviewed SQL section; do not overwrite another person's work.
- Use feature branches and pull requests in GitHub. Each owner should review and
  explain their component.
- Use Trello lists `To do`, `Doing`, `Review`, and `Done`; assign each card and
  link its pull request and tests.
- Keep payment in sandbox/mock mode and use synthetic member data.
- Document AI assistance and reused libraries in the final report. Do not try to
  disguise generated work as unaided work.
