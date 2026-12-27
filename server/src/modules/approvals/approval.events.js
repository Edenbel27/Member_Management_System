import { randomUUID } from "node:crypto";

export const MEMBERSHIP_EVENTS = Object.freeze({
  APPLICATION_SUBMITTED: "ApplicationSubmitted",
  MEMBER_APPROVED: "MemberApproved",
  APPLICATION_REJECTED: "ApplicationRejected",
  APPLICATION_CHANGES_REQUESTED: "ApplicationChangesRequested",
  MEMBER_RENEWED: "MemberRenewed",
  MEMBER_SUSPENDED: "MemberSuspended",
  MEMBER_REACTIVATED: "MemberReactivated",
  MEMBER_EXITED: "MemberExited",
  FEE_PAID: "MembershipFeePaid",
});

const VALID_EVENT_TYPES = new Set(Object.values(MEMBERSHIP_EVENTS));

/**
 * Standardized domain event envelope consumed by downstream modules
 * (e.g. Notifications, Reports, Digital Member Card).
 *
 * Payload contracts:
 * - MemberApproved: { applicationId, membershipId, memberId, planCode, planId, feeAmount, currency, startDate, endDate, renewalDueDate, graceUntil, reviewedBy }
 * - ApplicationRejected: { applicationId, memberId, requestedPlan, reason, reviewedBy }
 * - ApplicationChangesRequested: { applicationId, memberId, requestedPlan, notes, reviewedBy }
 * - MemberRenewed: { membershipId, memberId, planCode, planId, feeAmount, currency, previousEndDate, endDate, renewalDueDate, graceUntil, renewedBy }
 * - MemberSuspended: { membershipId, memberId, reason, suspendedAt, actedBy }
 * - MemberReactivated: { membershipId, memberId, notes, actedBy }
 * - MemberExited: { membershipId, memberId, reason, exitedAt, actedBy }
 */
export function createEventEnvelope(eventType, data = {}) {
  if (!VALID_EVENT_TYPES.has(eventType)) {
    throw new Error(`Unsupported membership event type: ${eventType}`);
  }
  return Object.freeze({
    eventId: randomUUID(),
    eventType,
    version: "1.0",
    occurredAt: new Date().toISOString(),
    source: "approvals",
    data: Object.freeze({ ...data }),
  });
}

/**
 * In-process publish/subscribe event bus for loose coupling inside the
 * modular monolith. Handler failures are isolated so a notification outage
 * cannot roll back an already-recorded approval decision.
 */
export function createApprovalEventBus() {
  const listeners = new Map();

  function subscribe(eventType, handler) {
    if (!VALID_EVENT_TYPES.has(eventType)) {
      throw new Error(`Cannot subscribe to unsupported event type: ${eventType}`);
    }
    if (typeof handler !== "function") {
      throw new TypeError("Event handler must be a function.");
    }

    let handlers = listeners.get(eventType);
    if (!handlers) {
      handlers = new Set();
      listeners.set(eventType, handlers);
    }
    handlers.add(handler);

    return () => {
      handlers.delete(handler);
    };
  }

  async function publish(eventType, data = {}) {
    const envelope = createEventEnvelope(eventType, data);
    const handlers = Array.from(listeners.get(eventType) || []);

    if (handlers.length === 0) {
      return { envelope, delivered: 0, failed: 0 };
    }

    const results = await Promise.allSettled(
      handlers.map((handler) => Promise.resolve().then(() => handler(envelope))),
    );

    let delivered = 0;
    let failed = 0;
    for (const result of results) {
      if (result.status === "fulfilled") {
        delivered += 1;
      } else {
        failed += 1;
        console.error(
          `Event handler failed for ${eventType}:`,
          result.reason?.message || result.reason,
        );
      }
    }

    return { envelope, delivered, failed };
  }

  function listenerCount(eventType) {
    return listeners.get(eventType)?.size || 0;
  }

  return { subscribe, publish, listenerCount };
}

export const approvalEventBus = createApprovalEventBus();
