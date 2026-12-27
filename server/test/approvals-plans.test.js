import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/app.js";
import {
  MEMBERSHIP_EVENTS,
  createApprovalEventBus,
  createEventEnvelope,
} from "../src/modules/approvals/approval.events.js";
import {
  canTransitionApplication,
  canTransitionMembership,
  resolveReviewAction,
  validateTextNote,
} from "../src/modules/approvals/approval.service.js";
import {
  calculateMembershipSchedule,
  calculateRenewalSchedule,
  validateCreatePlanInput,
  validateUpdatePlanInput,
} from "../src/modules/plans/plan.service.js";

const STAFF_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
const APP_ID = "33333333-3333-4333-8333-333333333333";
const MONTHLY_PLAN_ID = "44444444-4444-4444-8444-444444444444";
const ANNUAL_PLAN_ID = "55555555-5555-4555-8555-555555555555";
const INACTIVE_PLAN_ID = "66666666-6666-4666-8666-666666666666";

function createInMemoryStore() {
  const now = "2026-12-01T10:00:00.000Z";
  return {
    profiles: [
      { id: STAFF_ID, full_name: "Staff Reviewer", phone: "0911000001", role: "staff" },
      { id: MEMBER_ID, full_name: "Gym Member", phone: "0911000002", role: "member" },
    ],
    membership_plans: [
      {
        id: MONTHLY_PLAN_ID,
        code: "monthly",
        name: "Monthly Membership",
        description: "30 days access",
        duration_days: 30,
        fee_amount: 1500,
        currency: "ETB",
        grace_period_days: 7,
        is_active: true,
        created_by: STAFF_ID,
        created_at: now,
        updated_at: now,
      },
      {
        id: ANNUAL_PLAN_ID,
        code: "annual",
        name: "Annual Membership",
        description: "365 days access",
        duration_days: 365,
        fee_amount: 14000,
        currency: "ETB",
        grace_period_days: 14,
        is_active: true,
        created_by: STAFF_ID,
        created_at: now,
        updated_at: now,
      },
      {
        id: INACTIVE_PLAN_ID,
        code: "legacy-vip",
        name: "Legacy VIP",
        description: "Retired plan",
        duration_days: 60,
        fee_amount: 5000,
        currency: "ETB",
        grace_period_days: 5,
        is_active: false,
        created_by: STAFF_ID,
        created_at: now,
        updated_at: now,
      },
    ],
    membership_applications: [
      {
        id: APP_ID,
        member_id: MEMBER_ID,
        requested_plan: "monthly",
        status: "pending",
        reviewed_by: null,
        reviewed_at: null,
        review_notes: null,
        created_at: now,
        updated_at: now,
      },
    ],
    memberships: [],
    membership_status_history: [],
  };
}

function createFakeClientFactory(store) {
  function tokenToUser(token) {
    if (token === "staff-token") {
      return { id: STAFF_ID, email: "staff@example.test" };
    }
    if (token === "member-token") {
      return { id: MEMBER_ID, email: "member@example.test" };
    }
    return null;
  }

  return (accessToken) => ({
    auth: {
      getUser: async (token) => {
        const user = tokenToUser(token || accessToken);
        if (!user) {
          return { data: { user: null }, error: { message: "Invalid token" } };
        }
        return { data: { user }, error: null };
      },
    },
    from(table) {
      if (!Object.prototype.hasOwnProperty.call(store, table)) {
        throw new Error(`Unexpected table: ${table}`);
      }

      const state = {
        mode: "select",
        payload: null,
        filters: [],
        orderBy: null,
        single: false,
        maybeSingle: false,
        selectClause: "*",
      };

      function matches(row) {
        return state.filters.every((filter) => {
          if (filter.type === "eq") {
            return row[filter.col] === filter.val;
          }
          if (filter.type === "in") {
            return filter.vals.includes(row[filter.col]);
          }
          return true;
        });
      }

      function hydrate(row) {
        const copy = { ...row };
        if (table === "membership_applications" && state.selectClause.includes("profile:profiles")) {
          const profile = store.profiles.find((p) => p.id === row.member_id);
          copy.profile = profile ? { full_name: profile.full_name, phone: profile.phone } : null;
        }
        if (table === "memberships" && state.selectClause.includes("plan:membership_plans")) {
          const plan = store.membership_plans.find((p) => p.id === row.plan_id);
          copy.plan = plan
            ? { code: plan.code, name: plan.name, duration_days: plan.duration_days }
            : null;
        }
        return copy;
      }

      function execute() {
        const rows = store[table];
        const ts = new Date().toISOString();

        if (state.mode === "insert") {
          if (table === "membership_plans") {
            const exists = rows.some((r) => r.code === state.payload.code);
            if (exists) {
              return { data: null, error: { code: "23505", message: "duplicate key" } };
            }
          }
          if (table === "memberships" && state.payload.application_id) {
            const exists = rows.some((r) => r.application_id === state.payload.application_id);
            if (exists) {
              return { data: null, error: { code: "23505", message: "duplicate key" } };
            }
          }
          const created = {
            id: randomUUID(),
            ...state.payload,
            created_at: ts,
            updated_at: ts,
          };
          rows.push(created);
          return { data: hydrate(created), error: null };
        }

        if (state.mode === "update") {
          const targets = rows.filter(matches);
          const updated = targets.map((row) => {
            Object.assign(row, state.payload, { updated_at: ts });
            return hydrate(row);
          });
          if (state.single) {
            return updated.length === 1
              ? { data: updated[0], error: null }
              : { data: null, error: { code: "PGRST116", message: "No row updated" } };
          }
          if (state.maybeSingle) {
            return { data: updated[0] || null, error: null };
          }
          return { data: updated, error: null };
        }

        let selected = rows.filter(matches).map(hydrate);
        if (state.orderBy) {
          const { col, ascending } = state.orderBy;
          selected = selected.sort((a, b) => {
            if (a[col] < b[col]) return ascending ? -1 : 1;
            if (a[col] > b[col]) return ascending ? 1 : -1;
            return 0;
          });
        }

        if (state.single) {
          return selected.length === 1
            ? { data: selected[0], error: null }
            : { data: null, error: { code: "PGRST116", message: "Row not found" } };
        }
        if (state.maybeSingle) {
          return { data: selected[0] || null, error: null };
        }
        return { data: selected, error: null };
      }

      const builder = {
        select(clause = "*") {
          state.selectClause = clause;
          return builder;
        },
        insert(payload) {
          state.mode = "insert";
          state.payload = payload;
          return builder;
        },
        update(payload) {
          state.mode = "update";
          state.payload = payload;
          return builder;
        },
        eq(col, val) {
          state.filters.push({ type: "eq", col, val });
          return builder;
        },
        in(col, vals) {
          state.filters.push({ type: "in", col, vals });
          return builder;
        },
        order(col, { ascending = true } = {}) {
          state.orderBy = { col, ascending };
          return builder;
        },
        single() {
          state.single = true;
          return Promise.resolve(execute());
        },
        maybeSingle() {
          state.maybeSingle = true;
          return Promise.resolve(execute());
        },
        then(onFulfilled, onRejected) {
          return Promise.resolve(execute()).then(onFulfilled, onRejected);
        },
      };

      return builder;
    },
  });
}

async function withApp(options, run) {
  const server = createApp(options).listen(0, "127.0.0.1");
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

// -----------------------------------------------------------------------------
// Unit tests: plans & fees service
// -----------------------------------------------------------------------------

test("validateCreatePlanInput accepts valid plan and normalizes code/currency", () => {
  const { value, errors } = validateCreatePlanInput({
    code: " Student-Monthly ",
    name: "Student Monthly",
    description: "Discounted plan for students",
    durationDays: 30,
    feeAmount: 999.995,
    currency: "etb",
    gracePeriodDays: 5,
  });

  assert.deepEqual(errors, []);
  assert.equal(value.code, "student-monthly");
  assert.equal(value.currency, "ETB");
  assert.equal(value.fee_amount, 1000);
  assert.equal(value.duration_days, 30);
  assert.equal(value.grace_period_days, 5);
  assert.equal(value.is_active, true);
});

test("validateCreatePlanInput rejects invalid code, negative fee, and non-integer duration", () => {
  const { errors } = validateCreatePlanInput({
    code: "BAD CODE!",
    name: "",
    durationDays: 12.5,
    feeAmount: -10,
    currency: "ET",
  });

  assert.ok(errors.length >= 4);
});

test("validateUpdatePlanInput rejects empty payload and code mutations", () => {
  assert.ok(validateUpdatePlanInput({}).errors.length > 0);
  assert.ok(validateUpdatePlanInput({ code: "new-code" }).errors.length > 0);
  const ok = validateUpdatePlanInput({ feeAmount: 1800, isActive: false });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.value, { fee_amount: 1800, is_active: false });
});

test("calculateMembershipSchedule and calculateRenewalSchedule compute UTC dates accurately", () => {
  const plan = { duration_days: 30, fee_amount: 1500, currency: "ETB", grace_period_days: 7 };
  const initial = calculateMembershipSchedule(plan, "2026-12-01");
  assert.deepEqual(initial, {
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    renewalDueDate: "2026-12-31",
    graceUntil: "2027-01-07",
    feeAmount: 1500,
    currency: "ETB",
  });

  const activeRenewal = calculateRenewalSchedule(
    { status: "active", end_date: "2027-01-10" },
    plan,
    new Date("2026-12-27T00:00:00.000Z"),
  );
  assert.equal(activeRenewal.startDate, "2027-01-10");
  assert.equal(activeRenewal.endDate, "2027-02-09");

  const expiredRenewal = calculateRenewalSchedule(
    { status: "expired", end_date: "2026-11-01" },
    plan,
    new Date("2026-12-27T00:00:00.000Z"),
  );
  assert.equal(expiredRenewal.startDate, "2026-12-27");
  assert.equal(expiredRenewal.endDate, "2027-01-26");
});

// -----------------------------------------------------------------------------
// Unit tests: approval state machine & events
// -----------------------------------------------------------------------------

test("approval and membership transition rules enforce valid lifecycle paths", () => {
  assert.equal(canTransitionApplication("pending", "approve"), true);
  assert.equal(canTransitionApplication("pending", "reject"), true);
  assert.equal(canTransitionApplication("pending", "request_changes"), true);
  assert.equal(canTransitionApplication("changes_requested", "approve"), true);
  assert.equal(canTransitionApplication("changes_requested", "request_changes"), false);
  assert.equal(canTransitionApplication("approved", "reject"), false);
  assert.equal(canTransitionApplication("rejected", "approve"), false);

  assert.equal(canTransitionMembership("active", "renew"), true);
  assert.equal(canTransitionMembership("active", "suspend"), true);
  assert.equal(canTransitionMembership("active", "exit"), true);
  assert.equal(canTransitionMembership("suspended", "renew"), false);
  assert.equal(canTransitionMembership("suspended", "reactivate"), true);
  assert.equal(canTransitionMembership("expired", "renew"), true);
  assert.equal(canTransitionMembership("exited", "reactivate"), false);
});

test("resolveReviewAction and validateTextNote normalize and validate inputs", () => {
  assert.deepEqual(resolveReviewAction({ decision: "approved" }), {
    action: "approve",
    newStatus: "approved",
    error: null,
  });
  assert.deepEqual(resolveReviewAction({ action: "request_changes" }), {
    action: "request_changes",
    newStatus: "changes_requested",
    error: null,
  });
  assert.ok(resolveReviewAction({ decision: "maybe" }).error);
  assert.ok(validateTextNote("  ", { required: true, label: "Reason" }).error);
  assert.equal(validateTextNote(" Valid note ", { required: true }).value, "Valid note");
});

test("approvalEventBus delivers standard envelope and isolates failing handlers", async () => {
  const bus = createApprovalEventBus();
  const received = [];

  const unsubscribeBad = bus.subscribe(MEMBERSHIP_EVENTS.MEMBER_APPROVED, async () => {
    throw new Error("Simulated notification outage");
  });
  bus.subscribe(MEMBERSHIP_EVENTS.MEMBER_APPROVED, (envelope) => {
    received.push(envelope);
  });

  const result = await bus.publish(MEMBERSHIP_EVENTS.MEMBER_APPROVED, { memberId: MEMBER_ID });
  assert.equal(result.delivered, 1);
  assert.equal(result.failed, 1);
  assert.equal(received.length, 1);
  assert.equal(received[0].eventType, "MemberApproved");
  assert.equal(received[0].source, "approvals");
  assert.equal(received[0].data.memberId, MEMBER_ID);

  unsubscribeBad();
  assert.equal(bus.listenerCount(MEMBERSHIP_EVENTS.MEMBER_APPROVED), 1);
  assert.throws(() => createEventEnvelope("UnknownEvent", {}));
});

// -----------------------------------------------------------------------------
// HTTP integration & contract tests: /api/plans
// -----------------------------------------------------------------------------

test("plans endpoints enforce roles, support CRUD, soft delete, and fee quotes", async () => {
  const store = createInMemoryStore();
  const createClient = createFakeClientFactory(store);

  await withApp({ createClient }, async (baseUrl) => {
    // Public active plan list
    const listRes = await fetch(`${baseUrl}/api/plans`);
    assert.equal(listRes.status, 200);
    const activePlans = await listRes.json();
    assert.equal(activePlans.length, 2);
    assert.deepEqual(activePlans.map((p) => p.code), ["monthly", "annual"]);

    // includeInactive requires staff
    const unauthInactive = await fetch(`${baseUrl}/api/plans?includeInactive=true`);
    assert.equal(unauthInactive.status, 401);

    const memberInactive = await fetch(`${baseUrl}/api/plans?includeInactive=true`, {
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(memberInactive.status, 403);

    const staffInactive = await fetch(`${baseUrl}/api/plans?includeInactive=true`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(staffInactive.status, 200);
    assert.equal((await staffInactive.json()).length, 3);

    // Fee quote
    const quoteRes = await fetch(`${baseUrl}/api/plans/monthly/fee-quote?startDate=2026-12-01`);
    assert.equal(quoteRes.status, 200);
    const quote = await quoteRes.json();
    assert.equal(quote.feeAmount, 1500);
    assert.equal(quote.endDate, "2026-12-31");
    assert.equal(quote.graceUntil, "2027-01-07");

    // Reject member creating a plan
    const memberCreate = await fetch(`${baseUrl}/api/plans`, {
      method: "POST",
      headers: {
        Authorization: "Bearer member-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code: "quarterly",
        name: "Quarterly",
        durationDays: 90,
        feeAmount: 4000,
      }),
    });
    assert.equal(memberCreate.status, 403);

    // Staff creates plan
    const createRes = await fetch(`${baseUrl}/api/plans`, {
      method: "POST",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code: "quarterly",
        name: "Quarterly Membership",
        durationDays: 90,
        feeAmount: 4000,
      }),
    });
    assert.equal(createRes.status, 201);
    const createdPlan = await createRes.json();
    assert.equal(createdPlan.code, "quarterly");

    // Duplicate code -> 409
    const dupRes = await fetch(`${baseUrl}/api/plans`, {
      method: "POST",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code: "quarterly",
        name: "Duplicate",
        durationDays: 90,
        feeAmount: 4200,
      }),
    });
    assert.equal(dupRes.status, 409);

    // Staff updates plan fee
    const updateRes = await fetch(`${baseUrl}/api/plans/quarterly`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ feeAmount: 4250 }),
    });
    assert.equal(updateRes.status, 200);
    assert.equal((await updateRes.json()).fee_amount, 4250);

    // Staff soft-deactivates plan
    const deleteRes = await fetch(`${baseUrl}/api/plans/quarterly`, {
      method: "DELETE",
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(deleteRes.status, 200);
    assert.equal((await deleteRes.json()).is_active, false);

    // Inactive plan cannot be quoted
    const inactiveQuote = await fetch(`${baseUrl}/api/plans/quarterly/fee-quote`);
    assert.equal(inactiveQuote.status, 400);
  });
});

// -----------------------------------------------------------------------------
// HTTP integration & event-contract tests: /api/approvals
// -----------------------------------------------------------------------------

test("approval workflow covers review, membership creation, renew, suspend, reactivate, exit, history, and events", async () => {
  const store = createInMemoryStore();
  const createClient = createFakeClientFactory(store);
  const eventBus = createApprovalEventBus();
  const publishedEvents = [];

  for (const eventName of Object.values(MEMBERSHIP_EVENTS)) {
    eventBus.subscribe(eventName, (envelope) => {
      publishedEvents.push(envelope);
    });
  }

  await withApp({ createClient, eventBus }, async (baseUrl) => {
    // Member cannot access pending queue or review applications
    const memberPending = await fetch(`${baseUrl}/api/approvals/pending`, {
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(memberPending.status, 403);

    const memberReview = await fetch(`${baseUrl}/api/approvals/${APP_ID}/review`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer member-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ decision: "approved" }),
    });
    assert.equal(memberReview.status, 403);

    // Staff lists pending queue
    const pendingRes = await fetch(`${baseUrl}/api/approvals/pending`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(pendingRes.status, 200);
    const pending = await pendingRes.json();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].profile.full_name, "Gym Member");

    // Request changes without notes -> 400
    const missingNotes = await fetch(`${baseUrl}/api/approvals/${APP_ID}/review`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ decision: "changes_requested" }),
    });
    assert.equal(missingNotes.status, 400);

    // Request changes with notes -> 200
    const changesRes = await fetch(`${baseUrl}/api/approvals/${APP_ID}/review`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        decision: "changes_requested",
        notes: "Please confirm phone number.",
      }),
    });
    assert.equal(changesRes.status, 200);
    assert.equal((await changesRes.json()).application.status, "changes_requested");

    // Approve application -> creates membership + emits MemberApproved
    const approveRes = await fetch(`${baseUrl}/api/approvals/${APP_ID}/review`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        decision: "approved",
        notes: "Verified.",
        startDate: "2026-12-27",
      }),
    });
    assert.equal(approveRes.status, 200);
    const approvedBody = await approveRes.json();
    assert.equal(approvedBody.application.status, "approved");
    assert.equal(approvedBody.membership.status, "active");
    assert.equal(approvedBody.membership.fee_amount, 1500);
    assert.equal(approvedBody.membership.end_date, "2027-01-26");

    const membershipId = approvedBody.membership.id;

    // Cannot re-review an approved application
    const doubleReview = await fetch(`${baseUrl}/api/approvals/${APP_ID}/review`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ decision: "rejected", reason: "Too late" }),
    });
    assert.equal(doubleReview.status, 409);

    // Renew active membership with annual plan
    const renewRes = await fetch(`${baseUrl}/api/approvals/memberships/${membershipId}/renew`, {
      method: "POST",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ planCode: "annual", notes: "Upgraded to annual" }),
    });
    assert.equal(renewRes.status, 200);
    const renewed = await renewRes.json();
    assert.equal(renewed.membership.plan_id, ANNUAL_PLAN_ID);
    assert.equal(renewed.membership.fee_amount, 14000);
    assert.equal(renewed.membership.end_date, "2028-01-26");

    // Suspend requires reason
    const suspendBad = await fetch(`${baseUrl}/api/approvals/memberships/${membershipId}/suspend`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    assert.equal(suspendBad.status, 400);

    // Suspend succeeds
    const suspendRes = await fetch(`${baseUrl}/api/approvals/memberships/${membershipId}/suspend`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ reason: "Temporary freeze requested" }),
    });
    assert.equal(suspendRes.status, 200);
    assert.equal((await suspendRes.json()).membership.status, "suspended");

    // Cannot renew while suspended
    const renewWhileSuspended = await fetch(
      `${baseUrl}/api/approvals/memberships/${membershipId}/renew`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer staff-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(renewWhileSuspended.status, 409);

    // Reactivate succeeds
    const reactivateRes = await fetch(
      `${baseUrl}/api/approvals/memberships/${membershipId}/reactivate`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer staff-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ notes: "Freeze ended" }),
      },
    );
    assert.equal(reactivateRes.status, 200);
    assert.equal((await reactivateRes.json()).membership.status, "active");

    // Exit succeeds
    const exitRes = await fetch(`${baseUrl}/api/approvals/memberships/${membershipId}/exit`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ reason: "Member relocated" }),
    });
    assert.equal(exitRes.status, 200);
    assert.equal((await exitRes.json()).membership.status, "exited");

    // Cannot suspend exited membership
    const suspendExited = await fetch(
      `${baseUrl}/api/approvals/memberships/${membershipId}/suspend`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer staff-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ reason: "Should fail" }),
      },
    );
    assert.equal(suspendExited.status, 409);

    // Audit history contains all 5 membership transitions (changes_requested has no membership_id yet)
    const historyRes = await fetch(
      `${baseUrl}/api/approvals/memberships/${membershipId}/history`,
      { headers: { Authorization: "Bearer staff-token" } },
    );
    assert.equal(historyRes.status, 200);
    const history = await historyRes.json();
    assert.equal(history.length, 5);
    assert.deepEqual(
      history.map((h) => h.action).sort(),
      ["approve", "exit", "reactivate", "renew", "suspend"],
    );

    // Event contract verification
    assert.deepEqual(
      publishedEvents.map((e) => e.eventType),
      [
        "ApplicationChangesRequested",
        "MemberApproved",
        "MemberRenewed",
        "MemberSuspended",
        "MemberReactivated",
        "MemberExited",
      ],
    );
    const approvedEvent = publishedEvents.find((e) => e.eventType === "MemberApproved");
    assert.equal(approvedEvent.data.planCode, "monthly");
    assert.equal(approvedEvent.data.feeAmount, 1500);
    assert.equal(approvedEvent.data.membershipId, membershipId);
  });
});

test("rejecting an application records history and emits ApplicationRejected without creating a membership", async () => {
  const store = createInMemoryStore();
  const createClient = createFakeClientFactory(store);
  const eventBus = createApprovalEventBus();
  const events = [];
  eventBus.subscribe(MEMBERSHIP_EVENTS.APPLICATION_REJECTED, (e) => events.push(e));

  await withApp({ createClient, eventBus }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/approvals/${APP_ID}/review`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ decision: "rejected", reason: "Incomplete registration details." }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.application.status, "rejected");
    assert.equal(body.membership, null);
    assert.equal(store.memberships.length, 0);
    assert.equal(events.length, 1);
    assert.equal(events[0].data.reason, "Incomplete registration details.");
  });
});

test("reactivating an already-expired suspended membership returns 409", async () => {
  const store = createInMemoryStore();
  const expiredMembershipId = "77777777-7777-4777-8777-777777777777";
  store.memberships.push({
    id: expiredMembershipId,
    member_id: MEMBER_ID,
    application_id: APP_ID,
    plan_id: MONTHLY_PLAN_ID,
    status: "suspended",
    fee_amount: 1500,
    currency: "ETB",
    start_date: "2025-01-01",
    end_date: "2025-01-31",
    renewal_due_date: "2025-01-31",
    grace_until: "2025-02-07",
    suspended_at: "2025-01-10T00:00:00.000Z",
    suspension_reason: "Paused",
  });
  const createClient = createFakeClientFactory(store);

  await withApp({ createClient }, async (baseUrl) => {
    const res = await fetch(
      `${baseUrl}/api/approvals/memberships/${expiredMembershipId}/reactivate`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer staff-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ notes: "Trying to reactivate expired" }),
      },
    );
    assert.equal(res.status, 409);
  });
});
