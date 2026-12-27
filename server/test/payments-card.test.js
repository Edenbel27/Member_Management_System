import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/app.js";
import { MEMBERSHIP_EVENTS, createApprovalEventBus } from "../src/modules/approvals/approval.events.js";
import {
  createMemberCard,
  generateCardNumber,
  generateQrToken,
} from "../src/modules/members/member-card.service.js";
import {
  SUPPORTED_PROVIDERS,
  createPaymentAdapter,
  generateTransactionRef,
  validatePaymentInput,
} from "../src/modules/payments/payment.adapter.js";

const STAFF_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_MEMBER_ID = "33333333-3333-4333-8333-333333333333";
const PLAN_ID = "44444444-4444-4444-8444-444444444444";
const ACTIVE_MEMBERSHIP_ID = "55555555-5555-4555-8555-555555555555";
const SUSPENDED_MEMBERSHIP_ID = "66666666-6666-4666-8666-666666666666";

function createInMemoryStore() {
  const now = "2026-12-27T10:00:00.000Z";
  return {
    profiles: [
      { id: STAFF_ID, full_name: "Staff User", phone: "0911000001", role: "staff" },
      { id: MEMBER_ID, full_name: "Eden Member", phone: "0911000002", role: "member" },
      { id: OTHER_MEMBER_ID, full_name: "Other Member", phone: "0911000003", role: "member" },
    ],
    membership_plans: [
      {
        id: PLAN_ID,
        code: "monthly",
        name: "Monthly Membership",
        duration_days: 30,
        fee_amount: 1500,
        currency: "ETB",
        grace_period_days: 7,
        is_active: true,
      },
    ],
    memberships: [
      {
        id: ACTIVE_MEMBERSHIP_ID,
        member_id: MEMBER_ID,
        plan_id: PLAN_ID,
        status: "active",
        fee_amount: 1500,
        currency: "ETB",
        start_date: "2026-12-27",
        end_date: "2027-01-26",
        created_at: now,
      },
      {
        id: SUSPENDED_MEMBERSHIP_ID,
        member_id: OTHER_MEMBER_ID,
        plan_id: PLAN_ID,
        status: "suspended",
        fee_amount: 1500,
        currency: "ETB",
        start_date: "2026-12-01",
        end_date: "2026-12-31",
        created_at: now,
      },
    ],
    payments: [],
    member_cards: [],
  };
}

function createFakeClientFactory(store) {
  function tokenToUser(token) {
    if (token === "staff-token") return { id: STAFF_ID, email: "staff@example.test" };
    if (token === "member-token") return { id: MEMBER_ID, email: "member@example.test" };
    if (token === "other-token") return { id: OTHER_MEMBER_ID, email: "other@example.test" };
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
        return state.filters.every((f) => (f.type === "eq" ? row[f.col] === f.val : true));
      }

      function hydrate(row) {
        const copy = { ...row };
        if (table === "memberships" && state.selectClause.includes("plan:membership_plans")) {
          const plan = store.membership_plans.find((p) => p.id === row.plan_id);
          copy.plan = plan ? { code: plan.code, name: plan.name } : null;
        }
        return copy;
      }

      function execute() {
        const rows = store[table];
        const ts = new Date().toISOString();

        if (state.mode === "insert") {
          if (table === "payments" && state.payload.idempotency_key) {
            if (rows.some((r) => r.idempotency_key === state.payload.idempotency_key)) {
              return { data: null, error: { code: "23505", message: "duplicate idempotency key" } };
            }
          }
          if (table === "member_cards") {
            if (rows.some((r) => r.member_id === state.payload.member_id)) {
              return { data: null, error: { code: "23505", message: "duplicate card" } };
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
          const updated = rows.filter(matches).map((row) => {
            Object.assign(row, state.payload, { updated_at: ts });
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
// Unit tests: Payment adapter & Digital Member Card
// -----------------------------------------------------------------------------

test("validatePaymentInput accepts valid sandbox payloads and rejects bad values", () => {
  const ok = validatePaymentInput({
    membershipId: ACTIVE_MEMBERSHIP_ID,
    provider: "chapa_sandbox",
    paymentMethod: "mobile_money",
    idempotencyKey: "req-001",
    simulateOutcome: "completed",
  });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.value.provider, "chapa_sandbox");
  assert.equal(ok.value.paymentMethod, "mobile_money");

  const bad = validatePaymentInput({
    membershipId: "not-a-uuid",
    provider: "real_visa_prod",
    paymentMethod: "crypto",
    simulateOutcome: "mystery",
  });
  assert.equal(bad.errors.length, 4);
});

test("sandbox payment adapters expose uniform charge and refund contracts", async () => {
  for (const provider of SUPPORTED_PROVIDERS) {
    const adapter = createPaymentAdapter(provider);
    assert.equal(adapter.sandbox, true);
    const ref = generateTransactionRef(provider);
    assert.ok(ref.startsWith("SBX-"));

    const approved = await adapter.charge({
      amount: 1500,
      currency: "ETB",
      paymentMethod: "card",
      transactionRef: ref,
      simulateOutcome: "completed",
    });
    assert.equal(approved.status, "completed");
    assert.ok(approved.paidAt);

    const declined = await adapter.charge({
      amount: 1500,
      currency: "ETB",
      paymentMethod: "card",
      transactionRef: ref,
      simulateOutcome: "failed",
    });
    assert.equal(declined.status, "failed");
    assert.ok(declined.failureReason);

    const refunded = await adapter.refund({ transactionRef: ref, amount: 1500, currency: "ETB" });
    assert.equal(refunded.status, "refunded");
    assert.equal(refunded.providerResponse.code, "SANDBOX_REFUNDED");
  }
});

test("createMemberCard generates scannable PNG data URL, SVG, and privacy-safe QR payload", async () => {
  const card = await createMemberCard(
    {
      id: ACTIVE_MEMBERSHIP_ID,
      member_id: MEMBER_ID,
      status: "active",
      end_date: "2027-01-26",
    },
    { fullName: "Eden Member", planCode: "monthly", planName: "Monthly Membership" },
  );

  assert.match(generateCardNumber(new Date("2026-12-27T00:00:00Z")), /^GYM-2026-[0-9A-F]{6}$/);
  assert.equal(generateQrToken().length, 32);
  assert.equal(card.isActive, true);
  assert.match(card.cardNumber, /^GYM-\d{4}-[0-9A-F]{6}$/);
  assert.ok(card.qrDataUrl.startsWith("data:image/png;base64,"));
  assert.ok(card.qrSvg.includes("<svg"));
  assert.equal(card.qrPayload.memberId, MEMBER_ID);
  assert.equal("phone" in card.qrPayload, false);
  assert.equal("email" in card.qrPayload, false);
});

// -----------------------------------------------------------------------------
// HTTP integration & event-contract tests: /api/payments & /api/members/:id/card
// -----------------------------------------------------------------------------

test("payments workflow charges authoritative fee, supports idempotency, emits FEE_PAID, and allows staff refund", async () => {
  const store = createInMemoryStore();
  const createClient = createFakeClientFactory(store);
  const eventBus = createApprovalEventBus();
  const events = [];
  eventBus.subscribe(MEMBERSHIP_EVENTS.FEE_PAID, (env) => events.push(env));

  await withApp({ createClient, eventBus }, async (baseUrl) => {
    // Unauthenticated rejected
    const unauth = await fetch(`${baseUrl}/api/payments`, { method: "POST" });
    assert.equal(unauth.status, 401);

    // Other member cannot pay for someone else's membership
    const crossMember = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: {
        Authorization: "Bearer other-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ membershipId: ACTIVE_MEMBERSHIP_ID }),
    });
    assert.equal(crossMember.status, 403);

    // Cannot pay for suspended membership
    const suspendedPay = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: {
        Authorization: "Bearer other-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ membershipId: SUSPENDED_MEMBERSHIP_ID }),
    });
    assert.equal(suspendedPay.status, 409);

    // Member pays (tries to spoof amount=1, server ignores and uses DB fee=1500)
    const payRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: {
        Authorization: "Bearer member-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        membershipId: ACTIVE_MEMBERSHIP_ID,
        provider: "chapa_sandbox",
        paymentMethod: "mobile_money",
        idempotencyKey: "pay-key-1",
        amount: 1,
      }),
    });
    assert.equal(payRes.status, 201);
    const payBody = await payRes.json();
    assert.equal(payBody.sandbox, true);
    assert.equal(payBody.payment.amount, 1500);
    assert.equal(payBody.payment.currency, "ETB");
    assert.equal(payBody.payment.status, "completed");

    // FEE_PAID event emitted
    assert.equal(events.length, 1);
    assert.equal(events[0].eventType, "MembershipFeePaid");
    assert.equal(events[0].data.amount, 1500);

    // Idempotent replay returns 200 without duplicating payment or event
    const replayRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: {
        Authorization: "Bearer member-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        membershipId: ACTIVE_MEMBERSHIP_ID,
        idempotencyKey: "pay-key-1",
      }),
    });
    assert.equal(replayRes.status, 200);
    const replayBody = await replayRes.json();
    assert.equal(replayBody.idempotentReplay, true);
    assert.equal(store.payments.length, 1);
    assert.equal(events.length, 1);

    // Simulated failed payment does NOT emit FEE_PAID
    const failedRes = await fetch(`${baseUrl}/api/payments`, {
      method: "POST",
      headers: {
        Authorization: "Bearer member-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        membershipId: ACTIVE_MEMBERSHIP_ID,
        provider: "telebirr_sandbox",
        simulateOutcome: "failed",
      }),
    });
    assert.equal(failedRes.status, 201);
    assert.equal((await failedRes.json()).payment.status, "failed");
    assert.equal(events.length, 1);

    const completedPaymentId = payBody.payment.id;

    // Member cannot refund
    const memberRefund = await fetch(`${baseUrl}/api/payments/${completedPaymentId}/refund`, {
      method: "POST",
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(memberRefund.status, 403);

    // Staff refunds completed payment
    const staffRefund = await fetch(`${baseUrl}/api/payments/${completedPaymentId}/refund`, {
      method: "POST",
      headers: {
        Authorization: "Bearer staff-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ reason: "Test refund" }),
    });
    assert.equal(staffRefund.status, 200);
    assert.equal((await staffRefund.json()).payment.status, "refunded");

    // Double refund rejected
    const doubleRefund = await fetch(`${baseUrl}/api/payments/${completedPaymentId}/refund`, {
      method: "POST",
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(doubleRefund.status, 409);
  });
});

test("digital member card endpoint enforces access, auto-issues once, and returns JSON or SVG QR", async () => {
  const store = createInMemoryStore();
  const createClient = createFakeClientFactory(store);

  await withApp({ createClient }, async (baseUrl) => {
    // Another member cannot view someone else's card
    const forbidden = await fetch(`${baseUrl}/api/members/${MEMBER_ID}/card`, {
      headers: { Authorization: "Bearer other-token" },
    });
    assert.equal(forbidden.status, 403);

    // Non-active membership with no card -> 409
    const suspendedCard = await fetch(`${baseUrl}/api/members/${OTHER_MEMBER_ID}/card`, {
      headers: { Authorization: "Bearer other-token" },
    });
    assert.equal(suspendedCard.status, 409);

    // Active member receives auto-issued digital card with QR
    const firstCardRes = await fetch(`${baseUrl}/api/members/${MEMBER_ID}/card`, {
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(firstCardRes.status, 200);
    const firstCard = await firstCardRes.json();
    assert.equal(firstCard.fullName, "Eden Member");
    assert.equal(firstCard.planCode, "monthly");
    assert.equal(firstCard.isActive, true);
    assert.ok(firstCard.qrDataUrl.startsWith("data:image/png;base64,"));
    assert.equal(store.member_cards.length, 1);

    // Second request (by staff) reuses the exact same card number and token
    const staffCardRes = await fetch(`${baseUrl}/api/members/${MEMBER_ID}/card`, {
      headers: { Authorization: "Bearer staff-token" },
    });
    assert.equal(staffCardRes.status, 200);
    const secondCard = await staffCardRes.json();
    assert.equal(secondCard.cardNumber, firstCard.cardNumber);
    assert.equal(secondCard.qrToken, firstCard.qrToken);
    assert.equal(store.member_cards.length, 1);

    // SVG format endpoint
    const svgRes = await fetch(`${baseUrl}/api/members/${MEMBER_ID}/card?format=svg`, {
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(svgRes.status, 200);
    assert.match(svgRes.headers.get("content-type"), /image\/svg\+xml/);
    assert.ok((await svgRes.text()).includes("<svg"));

    // After membership is suspended, card reflects isActive=false
    store.memberships[0].status = "suspended";
    const afterSuspend = await fetch(`${baseUrl}/api/members/${MEMBER_ID}/card`, {
      headers: { Authorization: "Bearer member-token" },
    });
    assert.equal(afterSuspend.status, 200);
    assert.equal((await afterSuspend.json()).isActive, false);
  });
});
