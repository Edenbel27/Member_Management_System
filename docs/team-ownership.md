# Component integration guidelines

Task assignments, component ownership, and sprint progress are tracked on the
team's Trello board (`To do`, `Doing`, `Review`, `Done`) rather than in this
file.

## Integration rules

- Coordinate schema edits before merging. Keep each change in a migration or
  clearly reviewed SQL section; do not overwrite another person's work.
- Use feature branches and pull requests in GitHub. Each owner should review and
  explain their component.
- Link each Trello card to its corresponding pull request and tests.
- Keep payment in sandbox/mock mode and use synthetic member data.
- Document AI assistance and reused libraries in the final report. Do not try to
  disguise generated work as unaided work.
