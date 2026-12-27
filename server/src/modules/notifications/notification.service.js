import { randomUUID } from "node:crypto";
import { MEMBERSHIP_EVENTS } from "../approvals/approval.events.js";
import { addDaysUtc, formatDateUtc, isValidUuid, parseDateUtc } from "../plans/plan.service.js";

export const NOTIFICATION_CHANNELS = Object.freeze(["in_app", "email", "sms"]);
export const NOTIFICATION_STATUSES = Object.freeze(["queued", "sent", "failed", "read"]);
export const NOTIFICATION_COLUMNS = "id, recipient_id, event_type, channel, title, message, status, metadata, read_at, sent_at, created_at";

const MAX_EVENT_LOG_SIZE = 200;

/**
 * Default sandbox channel adapters. Never send real emails/SMS or require
 * external secrets during coursework development.
 */
export const DEFAULT_CHANNEL_ADAPTERS = Object.freeze({
  in_app: async (notification) => ({
    status: "sent",
    deliveryId: `INAPP-${randomUUID().slice(0, 8).toUpperCase()}`,
    deliveredAt: new Date().toISOString(),
    channel: "in_app",
    summary: `Stored in-app notice for ${notification.recipientId}`,
  }),
  email: async (notification) => ({
    status: "sent",
    deliveryId: `EMAIL-SBX-${randomUUID().slice(0, 8).toUpperCase()}`,
    deliveredAt: new Date().toISOString(),
    channel: "email",
    summary: `Sandbox email logged for ${notification.recipientId}: ${notification.title}`,
  }),
  sms: async (notification) => ({
    status: "sent",
    deliveryId: `SMS-SBX-${randomUUID().slice(0, 8).toUpperCase()}`,
    deliveredAt: new Date().toISOString(),
    channel: "sms",
    summary: `Sandbox SMS logged for ${notification.recipientId}: ${notification.title}`,
  }),
});

export function validateNotificationInput(body) {
  const errors = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { value: null, errors: ["Request body must be a JSON object."] };
  }

  const recipientId = body.recipientId ?? body.recipient_id;
  if (!isValidUuid(recipientId)) {
    errors.push("recipientId must be a valid UUID.");
  }

  const rawEventType = body.eventType ?? body.event_type ?? "ManualNotice";
  const eventType = typeof rawEventType === "string" ? rawEventType.trim() : "";
  if (eventType.length < 1 || eventType.length > 80) {
    errors.push("eventType must be between 1 and 80 characters.");
  }

  const rawChannel = body.channel ?? "in_app";
  const channel = typeof rawChannel === "string" ? rawChannel.trim().toLowerCase() : "";
  if (!NOTIFICATION_CHANNELS.includes(channel)) {
    errors.push(`channel must be one of: ${NOTIFICATION_CHANNELS.join(", ")}.`);
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 1 || title.length > 150) {
    errors.push("title must be between 1 and 150 characters.");
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (message.length < 1 || message.length > 2000) {
    errors.push("message must be between 1 and 2000 characters.");
  }

  const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
    ? body.metadata
    : {};

  if (errors.length > 0) {
    return { value: null, errors };
  }

  return {
    value: { recipientId, eventType, channel, title, message, metadata },
    errors: [],
  };
}

export function buildNotificationFromEvent(envelope, channel = "in_app") {
  const { eventType, data = {}, eventId, occurredAt } = envelope || {};
  const memberId = data.memberId;
  if (!memberId) {
    return null;
  }

  const baseMeta = { eventId, occurredAt, ...data };

  switch (eventType) {
    case MEMBERSHIP_EVENTS.MEMBER_APPROVED:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Membership Application Approved",
        message: `Your ${data.planCode || "gym"} membership has been approved. Fee: ${data.feeAmount ?? ""} ${data.currency || "ETB"}. Valid until ${data.endDate || "your due date"}.`,
        metadata: baseMeta,
      };
    case MEMBERSHIP_EVENTS.APPLICATION_REJECTED:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Membership Application Rejected",
        message: `Your ${data.requestedPlan || "gym"} membership application was not approved.${data.reason ? ` Reason: ${data.reason}` : ""}`,
        metadata: baseMeta,
      };
    case MEMBERSHIP_EVENTS.APPLICATION_CHANGES_REQUESTED:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Changes Requested on Your Application",
        message: `Staff requested changes to your ${data.requestedPlan || "gym"} application.${data.notes ? ` Notes: ${data.notes}` : ""}`,
        metadata: baseMeta,
      };
    case MEMBERSHIP_EVENTS.MEMBER_RENEWED:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Membership Renewed",
        message: `Your ${data.planCode || "gym"} membership has been renewed until ${data.endDate || "the new due date"}. Fee: ${data.feeAmount ?? ""} ${data.currency || "ETB"}.`,
        metadata: baseMeta,
      };
    case MEMBERSHIP_EVENTS.MEMBER_SUSPENDED:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Membership Suspended",
        message: `Your gym membership has been suspended.${data.reason ? ` Reason: ${data.reason}` : ""}`,
        metadata: baseMeta,
      };
    case MEMBERSHIP_EVENTS.MEMBER_REACTIVATED:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Membership Reactivated",
        message: `Your gym membership is active again.${data.notes ? ` Notes: ${data.notes}` : ""}`,
        metadata: baseMeta,
      };
    case MEMBERSHIP_EVENTS.MEMBER_EXITED:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Membership Closed",
        message: `Your gym membership has been closed.${data.reason ? ` Reason: ${data.reason}` : ""}`,
        metadata: baseMeta,
      };
    case MEMBERSHIP_EVENTS.FEE_PAID:
      return {
        recipientId: memberId,
        eventType,
        channel,
        title: "Payment Receipt Confirmed (Sandbox)",
        message: `We recorded your sandbox payment of ${data.amount ?? ""} ${data.currency || "ETB"} via ${data.provider || "mock"}. Reference: ${data.transactionRef || "N/A"}.`,
        metadata: baseMeta,
      };
    default:
      return null;
  }
}

export function findDueRenewals(memberships = [], { daysAhead = 7, referenceDate = new Date() } = {}) {
  const today = parseDateUtc(formatDateUtc(referenceDate));
  const horizon = addDaysUtc(today, daysAhead);
  const todayStr = formatDateUtc(today);
  const horizonStr = formatDateUtc(horizon);

  return memberships.filter((m) => (
    m.status === "active"
    && typeof m.renewal_due_date === "string"
    && m.renewal_due_date >= todayStr
    && m.renewal_due_date <= horizonStr
  ));
}

export function createNotificationService({
  channelAdapters = DEFAULT_CHANNEL_ADAPTERS,
  defaultChannel = "in_app",
} = {}) {
  const eventLog = [];

  function pushEventLog(entry) {
    eventLog.unshift(entry);
    if (eventLog.length > MAX_EVENT_LOG_SIZE) {
      eventLog.length = MAX_EVENT_LOG_SIZE;
    }
  }

  async function deliver(notification, { supabase = null, recordInLog = true } = {}) {
    const { value, errors } = validateNotificationInput({
      channel: defaultChannel,
      ...notification,
    });
    if (errors.length > 0) {
      throw new Error(errors[0]);
    }

    const adapter = channelAdapters[value.channel];
    if (typeof adapter !== "function") {
      throw new Error(`No delivery adapter configured for channel '${value.channel}'.`);
    }

    let deliveryResult;
    let status = "sent";
    try {
      deliveryResult = await adapter(value);
      status = deliveryResult?.status || "sent";
    } catch (error) {
      status = "failed";
      deliveryResult = {
        status: "failed",
        error: error?.message || "Notification delivery failed.",
        deliveredAt: new Date().toISOString(),
      };
    }

    const sentAt = deliveryResult?.deliveredAt || new Date().toISOString();
    let stored = null;

    if (supabase) {
      const { data, error } = await supabase
        .from("notifications")
        .insert({
          recipient_id: value.recipientId,
          event_type: value.eventType,
          channel: value.channel,
          title: value.title,
          message: value.message,
          status,
          metadata: {
            ...value.metadata,
            delivery: deliveryResult,
          },
          sent_at: sentAt,
        })
        .select(NOTIFICATION_COLUMNS)
        .single();

      if (error) {
        console.error("Could not persist notification:", error.code);
        throw error;
      }
      stored = data;
    }

    const logEntry = stored || {
      id: randomUUID(),
      recipient_id: value.recipientId,
      event_type: value.eventType,
      channel: value.channel,
      title: value.title,
      message: value.message,
      status,
      metadata: { ...value.metadata, delivery: deliveryResult },
      read_at: null,
      sent_at: sentAt,
      created_at: sentAt,
    };

    if (recordInLog) {
      pushEventLog(logEntry);
    }

    return { notification: logEntry, delivery: deliveryResult, persisted: Boolean(stored) };
  }

  async function sendRenewalReminders({
    supabase,
    daysAhead = 7,
    channel = defaultChannel,
    referenceDate = new Date(),
  }) {
    const { data: memberships, error } = await supabase
      .from("memberships")
      .select("id, member_id, plan_id, status, fee_amount, currency, renewal_due_date, end_date, plan:membership_plans(code, name)")
      .eq("status", "active");

    if (error) {
      console.error("Could not load memberships for renewal reminders:", error.code);
      throw error;
    }

    const dueMemberships = findDueRenewals(memberships || [], { daysAhead, referenceDate });
    const notifications = [];

    for (const membership of dueMemberships) {
      const planLabel = membership.plan?.name || membership.plan?.code || "gym";
      const result = await deliver(
        {
          recipientId: membership.member_id,
          eventType: "RenewalReminder",
          channel,
          title: "Upcoming Membership Renewal Reminder",
          message: `Your ${planLabel} membership is due for renewal on ${membership.renewal_due_date}. Fee: ${membership.fee_amount} ${membership.currency || "ETB"}.`,
          metadata: {
            membershipId: membership.id,
            planCode: membership.plan?.code || null,
            renewalDueDate: membership.renewal_due_date,
            feeAmount: membership.fee_amount,
            currency: membership.currency || "ETB",
            daysAhead,
          },
        },
        { supabase },
      );
      notifications.push(result.notification);
    }

    return {
      checked: (memberships || []).length,
      dueCount: dueMemberships.length,
      remindersSent: notifications.length,
      notifications,
    };
  }

  function getEventLog({ limit = 50 } = {}) {
    return eventLog.slice(0, Math.max(1, Math.min(Number(limit) || 50, MAX_EVENT_LOG_SIZE)));
  }

  function clearEventLog() {
    eventLog.length = 0;
  }

  return {
    sendNotification: deliver,
    sendRenewalReminders,
    getEventLog,
    clearEventLog,
  };
}

const SUBSCRIBED_EVENTS = Object.freeze([
  MEMBERSHIP_EVENTS.MEMBER_APPROVED,
  MEMBERSHIP_EVENTS.APPLICATION_REJECTED,
  MEMBERSHIP_EVENTS.APPLICATION_CHANGES_REQUESTED,
  MEMBERSHIP_EVENTS.MEMBER_RENEWED,
  MEMBERSHIP_EVENTS.MEMBER_SUSPENDED,
  MEMBERSHIP_EVENTS.MEMBER_REACTIVATED,
  MEMBERSHIP_EVENTS.MEMBER_EXITED,
  MEMBERSHIP_EVENTS.FEE_PAID,
]);

/**
 * Connects Hanif's notification component to Dagmawit/Eden y's domain event bus
 * without modifying any of their source files.
 */
export function registerNotificationEventHandlers(
  eventBus,
  notificationService,
  { channel = "in_app" } = {},
) {
  const unsubscribers = SUBSCRIBED_EVENTS.map((eventType) => (
    eventBus.subscribe(eventType, async (envelope) => {
      const notification = buildNotificationFromEvent(envelope, channel);
      if (notification) {
        await notificationService.sendNotification(notification);
      }
    })
  ));

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}

export const defaultNotificationService = createNotificationService();

export async function sendNotification(notification, options) {
  return defaultNotificationService.sendNotification(notification, options);
}
