# P6 Member Management System

A learning scaffold for the SWEG5107 P6 group project.

## Architecture

- `client/`: React user interface.
- `server/`: one Node.js API, organized into membership components.
- `database/`: database schema work and Supabase policies.
- `docs/`: team tasks, component design, and the API contract.
- `docker-compose.yml`: runs the React and Node.js development containers together.
- Supabase is configured as a hosted service; it is not started by Docker Compose.

The backend is a modular monolith: keep domain responsibilities in separate modules,
but do not create a separate server for every component. The team can use events
between modules, for example, approval emits `MemberApproved` and notifications
react to it.

## Start the scaffold

1. Install Docker Desktop and Node.js.
2. Create a Supabase project.
3. In the Supabase SQL Editor, run `database/schema.sql`.
4. Copy `.env.example` to `.env` and fill in `SUPABASE_URL` and
   `SUPABASE_ANON_KEY` with the project URL and anon/public key.
5. From the project root, run:

   ```text
   docker compose up --build
   ```

6. Open `http://localhost:5173` for the React app and
   `http://localhost:4000/health` for the API health check.

Sign-up creates member accounts only. To test the staff area, create a separate
account, then promote its profile to `staff` manually in Supabase SQL Editor using
the query at the end of `database/schema.sql`. Never expose role assignment in the
normal app. Do not enter real personal data while developing or demoing.

## Team workflow

- See `docs/team-ownership.md` for the component owners and handoff paths.
- Assign each task in `docs/TODO.md` to one teammate.
- Use a branch per task and a pull request for review.
- Each owner should understand, test, and explain their contribution.
- Document reused libraries, tools, datasets, and AI assistance in the report.

