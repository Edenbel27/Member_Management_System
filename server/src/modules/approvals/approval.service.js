export const APPLICATION_STATUSES = Object.freeze([
  "pending",
  "approved",
  "rejected",
  "changes_requested",
]);

export const MEMBERSHIP_STATUSES = Object.freeze([
  "active",
  "expired",
  "suspended",
  "exited",
]);

export const APPLICATION_TRANSITIONS = Object.freeze({
  pending: Object.freeze({
    approve: "approved",
    reject: "rejected",
    request_changes: "changes_requested",
  }),
  changes_requested: Object.freeze({
    approve: "approved",
    reject: "rejected",
  }),
  approved: Object.freeze({}),
  rejected: Object.freeze({}),
});

export const MEMBERSHIP_TRANSITIONS = Object.freeze({
  active: Object.freeze({
    renew: "active",
    suspend: "suspended",
    exit: "exited",
  }),
  expired: Object.freeze({
    renew: "active",
    exit: "exited",
  }),
  suspended: Object.freeze({
    reactivate: "active",
    exit: "exited",
  }),
  exited: Object.freeze({}),
});

const DECISION_TO_ACTION = Object.freeze({
  approve: "approve",
  approved: "approve",
  reject: "reject",
  rejected: "reject",
  request_changes: "request_changes",
  changes_requested: "request_changes",
});

export function resolveReviewAction(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { action: null, newStatus: null, error: "Request body must be a JSON object." };
  }

  const raw = body.decision ?? body.status ?? body.action;
  if (typeof raw !== "string") {
    return {
      action: null,
      newStatus: null,
      error: "Provide a review decision: approved, rejected, or changes_requested.",
    };
  }

  const normalized = raw.trim().toLowerCase();
  const action = DECISION_TO_ACTION[normalized];
  if (!action) {
    return {
      action: null,
      newStatus: null,
      error: "Invalid review decision. Use approved, rejected, or changes_requested.",
    };
  }

  const newStatus = APPLICATION_TRANSITIONS.pending[action];
  return { action, newStatus, error: null };
}

export function canTransitionApplication(currentStatus, action) {
  const allowed = APPLICATION_TRANSITIONS[currentStatus];
  return Boolean(allowed && Object.prototype.hasOwnProperty.call(allowed, action));
}

export function canTransitionMembership(currentStatus, action) {
  const allowed = MEMBERSHIP_TRANSITIONS[currentStatus];
  return Boolean(allowed && Object.prototype.hasOwnProperty.call(allowed, action));
}

export function validateTextNote(rawValue, { required = false, maxLength = 1000, label = "notes" } = {}) {
  if (rawValue === undefined || rawValue === null) {
    if (required) {
      return { value: null, error: `${label} is required for this action.` };
    }
    return { value: null, error: null };
  }

  if (typeof rawValue !== "string") {
    return { value: null, error: `${label} must be a string.` };
  }

  const trimmed = rawValue.trim();
  if (required && trimmed.length === 0) {
    return { value: null, error: `${label} is required for this action.` };
  }
  if (trimmed.length > maxLength) {
    return { value: null, error: `${label} must be at most ${maxLength} characters.` };
  }

  return { value: trimmed || null, error: null };
}

export const APPLICATION_COLUMNS = "id, member_id, requested_plan, status, reviewed_by, reviewed_at, review_notes, created_at, updated_at";
export const MEMBERSHIP_COLUMNS = "id, member_id, application_id, plan_id, status, fee_amount, currency, start_date, end_date, renewal_due_date, grace_until, last_renewed_at, suspended_at, suspension_reason, exited_at, exit_reason, created_at, updated_at";
export const HISTORY_COLUMNS = "id, entity_type, application_id, membership_id, previous_status, new_status, action, reason, acted_by, metadata, created_at";
