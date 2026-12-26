import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/app.js";

async function withApp(createClient, run) {
  const server = createApp({ createClient }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

function createClientForRole(role) {
  return () => ({
    auth: {
      getUser: async (token) => ({
        data: { user: { id: "user-123", email: `${role}@example.test`, token } },
        error: null,
      }),
    },
    from(table) {
      if (table === "profiles") {
        const query = {
          select() { return this; },
          eq() { return this; },
          maybeSingle: async () => ({
            data: {
              id: "user-123",
              full_name: "Test User",
              phone: null,
              role,
            },
            error: null,
          }),
        };
        return query;
      }

      if (table === "membership_applications") {
        return {
          insert(values) {
            this.values = values;
            return this;
          },
          select() { return this; },
          single: async function () {
            return {
              data: {
                id: "application-123",
                requested_plan: this.values.requested_plan,
                status: "pending",
                created_at: "2026-01-01T00:00:00.000Z",
              },
              error: null,
            };
          },
          order: async () => ({
            data: [{
              id: "application-123",
              member_id: "member-123",
              requested_plan: "monthly",
              status: "pending",
              created_at: "2026-01-01T00:00:00.000Z",
              profile: { full_name: "Gym Applicant", phone: null },
            }],
            error: null,
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  });
}

test("profile endpoint requires an access token", async () => {
  await withApp(createClientForRole("member"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(response.status, 401);
  });
});

test("member can read their verified profile", async () => {
  await withApp(createClientForRole("member"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: "Bearer valid-token" },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).role, "member");
  });
});

test("staff endpoint rejects a member role and accepts a staff role", async () => {
  await withApp(createClientForRole("member"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/staff`, {
      headers: { Authorization: "Bearer valid-token" },
    });
    assert.equal(response.status, 403);
  });

  await withApp(createClientForRole("staff"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/staff`, {
      headers: { Authorization: "Bearer valid-token" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { authorized: true });
  });
});

test("staff can retrieve membership applications with applicant details", async () => {
  await withApp(createClientForRole("staff"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/members`, {
      headers: { Authorization: "Bearer valid-token" },
    });
    assert.equal(response.status, 200);
    const applications = await response.json();
    assert.equal(applications.length, 1);
    assert.equal(applications[0].profile.full_name, "Gym Applicant");
    assert.equal(applications[0].status, "pending");
  });
});

test("gym member can submit a valid membership application", async () => {
  await withApp(createClientForRole("member"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/members`, {
      method: "POST",
      headers: {
        Authorization: "Bearer valid-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requestedPlan: "quarterly" }),
    });
    assert.equal(response.status, 201);
    const application = await response.json();
    assert.equal(application.requested_plan, "quarterly");
    assert.equal(application.status, "pending");
  });
});

test("invalid membership plan is rejected", async () => {
  await withApp(createClientForRole("member"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/members`, {
      method: "POST",
      headers: {
        Authorization: "Bearer valid-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requestedPlan: "lifetime" }),
    });
    assert.equal(response.status, 400);
  });
});

test("staff account cannot submit a member application", async () => {
  await withApp(createClientForRole("staff"), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/members`, {
      method: "POST",
      headers: {
        Authorization: "Bearer valid-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requestedPlan: "monthly" }),
    });
    assert.equal(response.status, 403);
  });
});
