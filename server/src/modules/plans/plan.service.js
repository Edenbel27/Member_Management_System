const PLAN_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function formatDateUtc(date) {
  return date.toISOString().slice(0, 10);
}

export function parseDateUtc(value) {
  if (value === undefined || value === null || value === "") {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value)) {
    return null;
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed;
}

export function addDaysUtc(date, days) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

export function roundMoney(amount) {
  return Number(Number(amount).toFixed(2));
}

export function calculateMembershipSchedule(plan, startDateInput) {
  if (!plan || !Number.isInteger(plan.duration_days) || plan.duration_days < 1) {
    throw new Error("A valid membership plan with positive duration_days is required.");
  }
  const startDate = startDateInput instanceof Date
    ? new Date(Date.UTC(
      startDateInput.getUTCFullYear(),
      startDateInput.getUTCMonth(),
      startDateInput.getUTCDate(),
    ))
    : parseDateUtc(startDateInput);

  if (!startDate) {
    throw new Error("Start date must be a valid YYYY-MM-DD date.");
  }

  const gracePeriodDays = Number.isInteger(plan.grace_period_days)
    ? plan.grace_period_days
    : 0;
  const endDate = addDaysUtc(startDate, plan.duration_days);
  const graceUntil = addDaysUtc(endDate, gracePeriodDays);

  return {
    startDate: formatDateUtc(startDate),
    endDate: formatDateUtc(endDate),
    renewalDueDate: formatDateUtc(endDate),
    graceUntil: formatDateUtc(graceUntil),
    feeAmount: roundMoney(plan.fee_amount),
    currency: plan.currency || "ETB",
  };
}

export function calculateRenewalSchedule(membership, plan, referenceDate = new Date()) {
  const today = parseDateUtc(formatDateUtc(referenceDate));
  const currentEndDate = parseDateUtc(membership?.end_date);

  const shouldExtendFromEndDate = membership?.status === "active"
    && currentEndDate !== null
    && currentEndDate >= today;

  const baseDate = shouldExtendFromEndDate ? currentEndDate : today;
  return calculateMembershipSchedule(plan, baseDate);
}

function readField(body, camelKey, snakeKey) {
  if (Object.prototype.hasOwnProperty.call(body, camelKey)) {
    return { provided: true, value: body[camelKey] };
  }
  if (Object.prototype.hasOwnProperty.call(body, snakeKey)) {
    return { provided: true, value: body[snakeKey] };
  }
  return { provided: false, value: undefined };
}

export function validateCreatePlanInput(body) {
  const errors = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { value: null, errors: ["Request body must be a JSON object."] };
  }

  const rawCode = typeof body.code === "string" ? body.code.trim().toLowerCase() : "";
  if (!PLAN_CODE_PATTERN.test(rawCode)) {
    errors.push("code must be 2–40 lowercase characters (a-z, 0-9, '-' or '_').");
  }

  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  if (rawName.length < 1 || rawName.length > 80) {
    errors.push("name must be between 1 and 80 characters.");
  }

  let description = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== "string" || body.description.trim().length > 500) {
      errors.push("description must be a string up to 500 characters.");
    } else {
      description = body.description.trim() || null;
    }
  }

  const durationField = readField(body, "durationDays", "duration_days");
  const durationDays = Number(durationField.value);
  if (!durationField.provided || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) {
    errors.push("durationDays must be an integer between 1 and 3650.");
  }

  const feeField = readField(body, "feeAmount", "fee_amount");
  const feeAmount = Number(feeField.value);
  if (!feeField.provided || !Number.isFinite(feeAmount) || feeAmount < 0) {
    errors.push("feeAmount must be a non-negative number.");
  }

  let currency = "ETB";
  if (body.currency !== undefined && body.currency !== null) {
    currency = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : "";
    if (!CURRENCY_PATTERN.test(currency)) {
      errors.push("currency must be a 3-letter ISO currency code (e.g. ETB, USD).");
    }
  }

  const graceField = readField(body, "gracePeriodDays", "grace_period_days");
  let gracePeriodDays = 7;
  if (graceField.provided && graceField.value !== undefined && graceField.value !== null) {
    gracePeriodDays = Number(graceField.value);
    if (!Number.isInteger(gracePeriodDays) || gracePeriodDays < 0 || gracePeriodDays > 90) {
      errors.push("gracePeriodDays must be an integer between 0 and 90.");
    }
  }

  const activeField = readField(body, "isActive", "is_active");
  let isActive = true;
  if (activeField.provided) {
    if (typeof activeField.value !== "boolean") {
      errors.push("isActive must be a boolean.");
    } else {
      isActive = activeField.value;
    }
  }

  if (errors.length > 0) {
    return { value: null, errors };
  }

  return {
    value: {
      code: rawCode,
      name: rawName,
      description,
      duration_days: durationDays,
      fee_amount: roundMoney(feeAmount),
      currency,
      grace_period_days: gracePeriodDays,
      is_active: isActive,
    },
    errors: [],
  };
}

export function validateUpdatePlanInput(body) {
  const errors = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { value: null, errors: ["Request body must be a JSON object."] };
  }

  if (Object.prototype.hasOwnProperty.call(body, "code")) {
    errors.push("code cannot be modified after a plan is created.");
  }

  const updates = {};

  if (Object.prototype.hasOwnProperty.call(body, "name")) {
    const rawName = typeof body.name === "string" ? body.name.trim() : "";
    if (rawName.length < 1 || rawName.length > 80) {
      errors.push("name must be between 1 and 80 characters.");
    } else {
      updates.name = rawName;
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, "description")) {
    if (body.description === null) {
      updates.description = null;
    } else if (typeof body.description !== "string" || body.description.trim().length > 500) {
      errors.push("description must be a string up to 500 characters.");
    } else {
      updates.description = body.description.trim() || null;
    }
  }

  const durationField = readField(body, "durationDays", "duration_days");
  if (durationField.provided) {
    const durationDays = Number(durationField.value);
    if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) {
      errors.push("durationDays must be an integer between 1 and 3650.");
    } else {
      updates.duration_days = durationDays;
    }
  }

  const feeField = readField(body, "feeAmount", "fee_amount");
  if (feeField.provided) {
    const feeAmount = Number(feeField.value);
    if (!Number.isFinite(feeAmount) || feeAmount < 0) {
      errors.push("feeAmount must be a non-negative number.");
    } else {
      updates.fee_amount = roundMoney(feeAmount);
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, "currency")) {
    const currency = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : "";
    if (!CURRENCY_PATTERN.test(currency)) {
      errors.push("currency must be a 3-letter ISO currency code (e.g. ETB, USD).");
    } else {
      updates.currency = currency;
    }
  }

  const graceField = readField(body, "gracePeriodDays", "grace_period_days");
  if (graceField.provided) {
    const gracePeriodDays = Number(graceField.value);
    if (!Number.isInteger(gracePeriodDays) || gracePeriodDays < 0 || gracePeriodDays > 90) {
      errors.push("gracePeriodDays must be an integer between 0 and 90.");
    } else {
      updates.grace_period_days = gracePeriodDays;
    }
  }

  const activeField = readField(body, "isActive", "is_active");
  if (activeField.provided) {
    if (typeof activeField.value !== "boolean") {
      errors.push("isActive must be a boolean.");
    } else {
      updates.is_active = activeField.value;
    }
  }

  if (errors.length === 0 && Object.keys(updates).length === 0) {
    errors.push("Provide at least one updatable field.");
  }

  if (errors.length > 0) {
    return { value: null, errors };
  }

  return { value: updates, errors: [] };
}

export async function findPlanByIdOrCode(supabase, identifier) {
  const column = isValidUuid(identifier) ? "id" : "code";
  const value = column === "code" ? String(identifier).trim().toLowerCase() : identifier;

  return supabase
    .from("membership_plans")
    .select(PLAN_COLUMNS)
    .eq(column, value)
    .maybeSingle();
}

export const PLAN_COLUMNS = "id, code, name, description, duration_days, fee_amount, currency, grace_period_days, is_active, created_by, created_at, updated_at";
