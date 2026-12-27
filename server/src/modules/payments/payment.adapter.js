import { randomBytes } from "node:crypto";
import { isValidUuid } from "../plans/plan.service.js";

export const SUPPORTED_PROVIDERS = Object.freeze([
  "mock",
  "chapa_sandbox",
  "telebirr_sandbox",
  "stripe_test",
]);

export const SUPPORTED_PAYMENT_METHODS = Object.freeze([
  "card",
  "mobile_money",
  "bank_transfer",
  "cash",
]);

export const PAYMENT_STATUSES = Object.freeze([
  "pending",
  "completed",
  "failed",
  "refunded",
]);

const SIMULATED_OUTCOMES = Object.freeze(["completed", "failed", "pending"]);

export function generateTransactionRef(provider = "mock") {
  const prefix = {
    mock: "SBX-MOCK",
    chapa_sandbox: "SBX-CHAPA",
    telebirr_sandbox: "SBX-TELE",
    stripe_test: "SBX-STRIPE",
  }[provider] || "SBX-PAY";

  const datePart = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const randomPart = randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}-${datePart}-${randomPart}`;
}

export function validatePaymentInput(body) {
  const errors = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { value: null, errors: ["Request body must be a JSON object."] };
  }

  const membershipId = body.membershipId ?? body.membership_id;
  if (!isValidUuid(membershipId)) {
    errors.push("membershipId must be a valid UUID.");
  }

  const rawProvider = body.provider ?? "mock";
  const provider = typeof rawProvider === "string" ? rawProvider.trim().toLowerCase() : "";
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    errors.push(`provider must be one of: ${SUPPORTED_PROVIDERS.join(", ")}.`);
  }

  const rawMethod = body.paymentMethod ?? body.payment_method ?? "card";
  const paymentMethod = typeof rawMethod === "string" ? rawMethod.trim().toLowerCase() : "";
  if (!SUPPORTED_PAYMENT_METHODS.includes(paymentMethod)) {
    errors.push(`paymentMethod must be one of: ${SUPPORTED_PAYMENT_METHODS.join(", ")}.`);
  }

  let idempotencyKey = null;
  const rawKey = body.idempotencyKey ?? body.idempotency_key;
  if (rawKey !== undefined && rawKey !== null && rawKey !== "") {
    if (typeof rawKey !== "string" || rawKey.trim().length < 1 || rawKey.trim().length > 120) {
      errors.push("idempotencyKey must be a string between 1 and 120 characters.");
    } else {
      idempotencyKey = rawKey.trim();
    }
  }

  const rawOutcome = body.simulateOutcome ?? body.simulate_outcome ?? "completed";
  const simulateOutcome = typeof rawOutcome === "string" ? rawOutcome.trim().toLowerCase() : "";
  if (!SIMULATED_OUTCOMES.includes(simulateOutcome)) {
    errors.push(`simulateOutcome must be one of: ${SIMULATED_OUTCOMES.join(", ")}.`);
  }

  if (errors.length > 0) {
    return { value: null, errors };
  }

  return {
    value: {
      membershipId,
      provider,
      paymentMethod,
      idempotencyKey,
      simulateOutcome,
    },
    errors: [],
  };
}

/**
 * Payment Adapter Pattern: exposes one uniform charge()/refund() contract
 * across sandbox/mock providers. Never moves real money or calls live APIs.
 */
function createSandboxProviderAdapter(providerName, displayName) {
  return Object.freeze({
    name: providerName,
    sandbox: true,
    async charge({ amount, currency, paymentMethod, transactionRef, simulateOutcome = "completed" }) {
      const processedAt = new Date().toISOString();
      const baseResponse = {
        provider: providerName,
        providerDisplayName: displayName,
        mode: "sandbox",
        reference: transactionRef,
        paymentMethod,
        amount: Number(Number(amount).toFixed(2)),
        currency,
        processedAt,
      };

      if (simulateOutcome === "failed") {
        return {
          status: "failed",
          paidAt: null,
          failureReason: `Simulated ${displayName} decline (sandbox mode).`,
          providerResponse: { ...baseResponse, code: "SANDBOX_DECLINED" },
        };
      }

      if (simulateOutcome === "pending") {
        return {
          status: "pending",
          paidAt: null,
          failureReason: null,
          providerResponse: { ...baseResponse, code: "SANDBOX_AWAITING_CONFIRMATION" },
        };
      }

      return {
        status: "completed",
        paidAt: processedAt,
        failureReason: null,
        providerResponse: { ...baseResponse, code: "SANDBOX_APPROVED" },
      };
    },
    async refund({ transactionRef, amount, currency }) {
      return {
        status: "refunded",
        providerResponse: {
          provider: providerName,
          providerDisplayName: displayName,
          mode: "sandbox",
          originalReference: transactionRef,
          refundedAmount: Number(Number(amount).toFixed(2)),
          currency,
          refundedAt: new Date().toISOString(),
          code: "SANDBOX_REFUNDED",
        },
      };
    },
  });
}

const ADAPTER_FACTORIES = Object.freeze({
  mock: () => createSandboxProviderAdapter("mock", "Mock Sandbox Provider"),
  chapa_sandbox: () => createSandboxProviderAdapter("chapa_sandbox", "Chapa Test Mode"),
  telebirr_sandbox: () => createSandboxProviderAdapter("telebirr_sandbox", "telebirr Sandbox"),
  stripe_test: () => createSandboxProviderAdapter("stripe_test", "Stripe Test Mode"),
});

export function createPaymentAdapter(providerName = "mock") {
  const factory = ADAPTER_FACTORIES[providerName];
  if (!factory) {
    throw new Error(`Unsupported payment provider: ${providerName}`);
  }
  return factory();
}

export const PAYMENT_COLUMNS = "id, membership_id, member_id, amount, currency, provider, payment_method, status, transaction_ref, idempotency_key, provider_response, failure_reason, paid_at, created_by, created_at, updated_at";
