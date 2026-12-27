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
  buildNotificationFromEvent,
  createNotificationService,
  findDueRenewals,
  registerNotificationEventHandlers,
  validateNotificationInput,
} from "../src/modules/notifications/notification.service.js";
import {
  buildMembershipReport,
  generateMembershipReportExcel,
  generateMembershipReportPdf,
  validateReportFilters,
} from "../src/modules/reports/report.service.js";

const STAFF_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_MEMBER_ID = "33333333-3333-4333-8333-333333333333";
const MONTHLY_PLAN_ID = "44444444-4444-4444-8444-444444444444";
const ANNUAL_PLAN_ID = "55555555-5555-4555-8555-555555555555";
const M1_ID = "66666666-6666-4666-8666-666666666666";
const M2_ID = "77777777-7777-4777-8777-777777777777";
const M3_ID = "88888888-8888-4888-8888-888888888888";

function futureDateString(daysFromNow) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

function createInMemoryStore() {
  const todayStr = futureDateString(0);
  const nowIso = new Date().toISOString();

  return {
    profiles: [
      { id: STAFF_ID, full_name: "Staff User", phone: "0911000001", role: "staff" },
      { id: MEMBER_ID, full_name: "Hanif Test Member", phone: "0911000002", role: "member" },
      { id: OTHER_MEMBER_ID, full_name: "Second Member", phone: "0911000003", role: "member" },
    ],
    membership_plans: [
      { id: MONTHLY_PLAN_ID, code: "monthly", name: "Monthly Membership", duration_days: 30, fee_amount: 1500, currency: "ETB" },
      { id: ANNUAL_PLAN_ID, code: "annual", name: "Annual Membership", duration_days: 365, fee_amount: 14000, currency: "ETB" },
    ],
    membership_applications: [
      { id: randomUUID(), member_id: MEMBER_ID, requested_plan: "monthly", status: "approved", created_at: nowIso },
      { id: randomUUID(), member_id: OTHER_MEMBER_ID, requested_plan: "annual", status: "pending", created_at: nowIso },
    ],
    memberships: [
      {
        id: M1_ID,
        member_id: MEMBER_ID,
        plan_id: MONTHLY_PLAN_ID,
        status: "active",
        fee_amount: 1500,
        currency: "ETB",
        start_date: todayStr,
        end_date: futureDateString(3),
        renewal_due_date: futureDateString(3),
        grace_until: futureDateString(10),
        created_at: nowIso,
      },
      {
        id: M2_ID,
        member_id: OTHER_MEMBER_ID,
        plan_id: ANNUAL_PLAN_ID,
        status: "active",
        fee_amount: 14000,
        currency: "ETB",
        start_date: todayStr,
        end_date: futureDateString(60),
        renewal_due_date: futureDateString(60),
        grace_until: futureDateString(74),
        created_at: nowIso,
      },
      {
        id: M3_ID,
        member_id: OTHER_MEMBER_ID,
        plan_id: MONTHLY_PLAN_ID,
        status: "expired",
        fee_amount: 1500,
        currency: "ETB",
        start_date: "2025-01-01",
        end_date: "2025-01-31",
        renewal_due_date: "2025-01-31",
        grace_until: "2025-02-07",
        created_at: "2025-01-01T00:00:00.000Z",
      },
    ],
    payments: [
      {
        id: randomUUID(),
        membership_id: M1_ID,
        member_id: MEMBER_ID,
        amount: 1500,
        currency: "ETB",
        provider: "chapa_sandbox",
        payment_method: "mobile_money",
        status: "completed",
        transaction_ref: "SBX-CHAPA-001",
        paid_at: nowIso,
        created_at: nowIso,
      },
      {
        id: randomUUID(),
        membership_id: M2_ID,
        member_id: OTHER_MEMBER_ID,
        amount: 14000,
        currency: "ETB",
        provider: "mock",
        payment_method: "card",
        status: "completed",
        transaction_ref: "SBX-MOCK-002",
        paid_at: nowIso,
        created_at: nowIso,
      },
      {
        id: randomUUID(),
        membership_id: M1_ID,
        member_id: MEMBER_ID,
        amount: 500,
        currency: "ETB",
        provider: "mock",
        payment_method: "card",
        status: "refunded",
        transaction_ref: "SBX-MOCK-003",
        paid_at: nowIso,
        created_at: nowIso,
      },
    ],
    notifications: [],
  };
}

function createFakeClientFactory(store) {
  function tokenToUser(token) {
    if (token === "staff-token") return { id: STAFF_ID, email: "staff@example.test" };
    if (token === "member-token") return { id: MEMBER_ID, email: "member@example.test" };
    return null;
  }

  return (accessToken) => ({
    auth: {
      getUser: async (token) => {
        const user = tokenToUser(token || accessToken);
        if (!user) return { data: { user: null }, error: { message: "Invalid token" } };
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
        return state.filters.every((f) => {
          if (f.type === "eq") return row[f.col] === f.val;
          if (f.type === "neq") return row[f.col] !== f.val;
          return true;
        });
      }

      function hydrate(row) {
        const copy = { ...row };
        if (table === "memberships") {
          if (state.selectClause.includes("plan:membership_plans")) {
            const plan = store.membership_plans.find((p) => p.id === row.plan_id);
            copy.plan = plan ? { code: plan.code, name: plan.name } : null;
          }
          if (state.selectClause.includes("profile:profiles")) {
            const profile = store.profiles.find((p) => p.id === row.member_id);
            copy.profile = profile ? { full_name: profile.full_name, phone: profile.phone } : null;
          }
        }
        return copy;
      }

      function execute() {
        const rows = store[table];
        const ts = new Date().toISOString();

        if (state.mode === "insert") {
          const created = {
            id: randomUUID(),
            ...state.payload,
            created_at: ts,
          };
          rows.push(created);
          return { data: hydrate(created), error: null };
        }

        if (state.mode === "update") {
          const updated = rows.filter(matches).map((row) => {
            Object.assign(row, state.payload);
            return hydrate(row);
          });
          if (state.maybeSingle) return { data: updated[0] || null, error: null };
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
            : { data: null, error: { code: "PGRST116", message: "Not found" } };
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
        neq(col, val) {
          state.filters.push({ type: "neq", col, val });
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
// Unit tests: Notifications & Reports
// -----------------------------------------------------------------------------

test("validateNotificationInput and buildNotificationFromEvent handle all fields and events", () => {
  const valid = validateNotificationInput({
    recipientId: MEMBER_ID,
    channel: "email",
    title: "Welcome",
    message: "Your membership is active.",
  });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.value.channel, "email");

  const invalid = validateNotificationInput({
    recipientId: "bad-id",
    channel: "carrier_pigeon",
    title: "",
    message: "",
  });
  assert.equal(invalid.errors.length, 4);

  const approvedNotice = buildNotificationFromEvent(
    createEventEnvelope(MEMBERSHIP_EVENTS.MEMBER_APPROVED, {
      memberId: MEMBER_ID,
      planCode: "monthly",
      feeAmount: 1500,
      currency: "ETB",
      endDate: "2027-01-26",
    }),
    "email",
  );
  assert.equal(approvedNotice.eventType, "MemberApproved");
  assert.equal(approvedNotice.recipientId, MEMBER_ID);
  assert.ok(approvedNotice.message.includes("1500 ETB"));

  const paidNotice = buildNotificationFromEvent(
    createEventEnvelope(MEMBERSHIP_EVENTS.FEE_PAID, {
      memberId: MEMBER_ID,
      amount: 1500,
      currency: "ETB",
      provider: "chapa_sandbox",
      transactionRef: "SBX-CHAPA-123",
    }),
  );
  assert.equal(paidNotice.eventType, "MembershipFeePaid");
  assert.ok(paidNotice.message.includes("SBX-CHAPA-123"));
});

test("findDueRenewals selects only active memberships due within the window", () => {
  const ref = new Date("2026-12-27T00:00:00.000Z");
  const list = [
    { id: "due-soon", status: "active", renewal_due_date: "2026-12-30" },
    { id: "too-far", status: "active", renewal_due_date: "2027-02-15" },
    { id: "suspended", status: "suspended", renewal_due_date: "2026-12-29" },
    { id: "past", status: "active", renewal_due_date: "2026-12-20" },
  ];

  const due = findDueRenewals(list, { daysAhead: 7, referenceDate: ref });
  assert.deepEqual(due.map((m) => m.id), ["due-soon"]);
});

test("registerNotificationEventHandlers delivers notices from domain event bus", async () => {
  const bus = createApprovalEventBus();
  const service = createNotificationService();
  const unsubscribe = registerNotificationEventHandlers(bus, service, { channel: "sms" });

  await bus.publish(MEMBERSHIP_EVENTS.MEMBER_APPROVED, {
    memberId: MEMBER_ID,
    planCode: "annual",
    feeAmount: 14000,
    currency: "ETB",
    endDate: "2027-12-27",
  });
  await bus.publish(MEMBERSHIP_EVENTS.FEE_PAID, {
    memberId: MEMBER_ID,
    amount: 14000,
    currency: "ETB",
    provider: "mock",
    transactionRef: "SBX-MOCK-999",
  });

  const log = service.getEventLog();
  assert.equal(log.length, 2);
  assert.equal(log[0].event_type, "MembershipFeePaid");
  assert.equal(log[1].event_type, "MemberApproved");
  assert.equal(log[0].channel, "sms");

  unsubscribe();
});

test("validateReportFilters, buildMembershipReport, PDF export, and Excel export work cleanly", async () => {
  assert.ok(validateReportFilters({ from: "2026-12-31", to: "2026-12-01" }).errors.length > 0);
  assert.ok(validateReportFilters({ format: "docx" }).errors.length > 0);

  const { filters, errors } = validateReportFilters({ format: "xlsx", dueWithinDays: "7" });
  assert.deepEqual(errors, []);
  assert.equal(filters.format, "xlsx");

  const store = createInMemoryStore();
  const report = buildMembershipReport({
    memberships: store.memberships.map((m) => ({
      ...m,
      plan: store.membership_plans.find((p) => p.id === m.plan_id),
      profile: store.profiles.find((p) => p.id === m.member_id),
    })),
    applications: store.membership_applications,
    payments: store.payments,
    filters,
  });

  assert.equal(report.summary.totalMemberships, 3);
  assert.equal(report.summary.activeMembers, 2);
  assert.equal(report.summary.expiredMembers, 1);
  assert.equal(report.summary.renewalsDue, 1);
  assert.equal(report.summary.pendingApplications, 1);
  assert.equal(report.summary.totalFeesCollected, 15500);
  assert.equal(report.summary.totalRefunded, 500);
  assert.equal(report.summary.netFeesCollected, 15000);

  const pdfBuffer = await generateMembershipReportPdf(report);
  assert.ok(Buffer.isBuffer(pdfBuffer));
  assert.equal(pdfBuffer.subarray(0, 5).toString("ascii"), "%PDF-");

  const excelBuffer = await generateMembershipReportExcel(report);
  assert.ok(Buffer.isBuffer(excelBuffer));
  assert.equal(excelBuffer.subarray(0, 2).toString("ascii"), "PK"); // ZIP header for .xlsx
});

// -----------------------------------------------------------------------------
// HTTP integration & cross-component event tests
// -----------------------------------------------------------------------------

test("notifications endpoints handle send, read, renewal reminders, and live event-bus delivery", async () => {
  const store = createInMemoryStore();
  const createClient = createFakeClientFactory(store);
  const eventBus = createApprovalEventBus();
  const notificationService = createNotificationService();

  await withApp({ createClient, eventBus, notificationService }, async (baseUrl) => {
    // Member cannot send notifications or run renewal reminders
    const memberSend = await fetch(`${baseUrl}/api/notifications/send`, {
      method: "POST",
      headers: {
        Authorization: "Bearer member-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ recipientId: MEMBER_ID, title: "Hi", message: "Test" }),
    });
    assert.equal(memberSend.status, 403);

    // Staff sends manual notification
    const sendRes = await fetch(`${baseUrl}/api/notifications/send`, {
      method: "POST",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        recipientId: MEMBER_ID,
        channel: "email",
        title: "Welcome to the gym",
        message: "Your onboarding is complete.",
      }),
    });
    assert.equal(sendRes.status, 201);
    const createdId = (await sendRes.json()).notification.id;

    // Recipient marks notification as read
    const readRes = await fetch(`${baseUrl}/api/notifications/${createdId}/read`, {
      method: "PATCH",
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(readRes.status, 200);
    assert.equal((await readRes.json()).status, "read");

    // Staff triggers renewal reminders (M1 is due in 3 days, M2 in 60 days)
    const reminderRes = await fetch(`${baseUrl}/api/notifications/renewal-reminders`, {
      method: "POST",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ daysAhead: 7, channel: "in_app" }),
    });
    assert.equal(reminderRes.status, 200);
    const reminderSummary = await reminderRes.json();
    assert.equal(reminderSummary.checked, 2);
    assert.equal(reminderSummary.dueCount, 1);
    assert.equal(reminderSummary.remindersSent, 1);

    // Simulate payment completed event -> notification subscriber captures it automatically
    await eventBus.publish(MEMBERSHIP_EVENTS.FEE_PAID, {
      memberId: MEMBER_ID,
      amount: 1500,
      currency: "ETB",
      provider: "chapa_sandbox",
      transactionRef: "SBX-CHAPA-LIVE",
    });

    const logRes = await fetch(`${baseUrl}/api/notifications/event-log`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(logRes.status, 200);
    const log = await logRes.json();
    assert.equal(log[0].event_type, "MembershipFeePaid");
  });
});

test("reports endpoints enforce staff role, filter properly, and export JSON, PDF, and Excel", async () => {
  const store = createInMemoryStore();
  const createClient = createFakeClientFactory(store);

  await withApp({ createClient }, async (baseUrl) => {
    // Member rejected
    const memberRes = await fetch(`${baseUrl}/api/reports/memberships`, {
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(memberRes.status, 403);

    // Filtered JSON report (monthly only)
    const monthlyRes = await fetch(`${baseUrl}/api/reports/memberships?planCode=monthly`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(monthlyRes.status, 200);
    const monthlyReport = await monthlyRes.json();
    assert.equal(monthlyReport.summary.totalMemberships, 2);
    assert.equal(monthlyReport.summary.activeMembers, 1);
    assert.equal(monthlyReport.summary.netFeesCollected, 1000);

    // Summary KPI endpoint
    const summaryRes = await fetch(`${baseUrl}/api/reports/summary`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(summaryRes.status, 200);
    assert.equal((await summaryRes.json()).summary.totalFeesCollected, 15500);

    // PDF export
    const pdfRes = await fetch(`${baseUrl}/api/reports/memberships?format=pdf`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers.get("content-type"), /application\/pdf/);
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBytes.subarray(0, 5).toString("ascii"), "%PDF-");

    // Excel export
    const xlsxRes = await fetch(`${baseUrl}/api/reports/memberships?format=xlsx`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(xlsxRes.status, 200);
    assert.match(
      xlsxRes.headers.get("content-type"),
      /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/,
    );
    const xlsxBytes = Buffer.from(await xlsxRes.arrayBuffer());
    assert.equal(xlsxBytes.subarray(0, 2).toString("ascii"), "PK");
  });
});
