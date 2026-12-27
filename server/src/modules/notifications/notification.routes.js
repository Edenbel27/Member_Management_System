import { Router } from "express";
import { approvalEventBus } from "../approvals/approval.events.js";
import { createAuthMiddleware } from "../auth/auth.middleware.js";
import { isValidUuid } from "../plans/plan.service.js";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_COLUMNS,
  NOTIFICATION_STATUSES,
  defaultNotificationService,
  registerNotificationEventHandlers,
  validateNotificationInput,
} from "./notification.service.js";

export function createNotificationRoutes(
  authMiddleware = createAuthMiddleware(),
  {
    notificationService = defaultNotificationService,
    eventBus = approvalEventBus,
    autoSubscribe = true,
  } = {},
) {
  const router = Router();
  const requireStaff = [
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
  ];

  if (autoSubscribe && eventBus && typeof eventBus.subscribe === "function") {
    registerNotificationEventHandlers(eventBus, notificationService);
  }

  // List notifications (RLS: members see their own, staff/admin see all)
  router.get("/", authMiddleware.requireAuth, async (request, response) => {
    const statusFilter = typeof request.query.status === "string"
      ? request.query.status.trim().toLowerCase()
      : null;
    const unreadOnly = request.query.unreadOnly === "true";

    if (statusFilter && !NOTIFICATION_STATUSES.includes(statusFilter)) {
      return response.status(400).json({ error: "Invalid notification status filter." });
    }

    try {
      let query = request.auth.supabase
        .from("notifications")
        .select(NOTIFICATION_COLUMNS)
        .order("created_at", { ascending: false });

      if (statusFilter) {
        query = query.eq("status", statusFilter);
      } else if (unreadOnly) {
        query = query.neq("status", "read");
      }

      const { data, error } = await query;
      if (error) {
        console.error("Could not load notifications:", error.code);
        return response.status(500).json({ error: "Notifications could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Notification listing failed:", error.name);
      return response.status(502).json({ error: "The notification service is unavailable." });
    }
  });

  // View recent in-process event-driven notification deliveries (staff/admin only)
  router.get("/event-log", ...requireStaff, (request, response) => {
    const limit = Number(request.query.limit || 50);
    return response.json(notificationService.getEventLog({ limit }));
  });

  // Mark a notification as read (owner or staff/admin via RLS)
  router.patch("/:notificationId/read", authMiddleware.requireAuth, async (request, response) => {
    const { notificationId } = request.params;
    if (!isValidUuid(notificationId)) {
      return response.status(400).json({ error: "Invalid notification ID format." });
    }

    try {
      const readAt = new Date().toISOString();
      const { data, error } = await request.auth.supabase
        .from("notifications")
        .update({ status: "read", read_at: readAt })
        .eq("id", notificationId)
        .select(NOTIFICATION_COLUMNS)
        .maybeSingle();

      if (error) {
        console.error("Could not mark notification as read:", error.code);
        return response.status(500).json({ error: "Notification could not be updated." });
      }
      if (!data) {
        return response.status(404).json({ error: "Notification not found." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Notification update failed:", error.name);
      return response.status(502).json({ error: "The notification service is unavailable." });
    }
  });

  // Send a custom notification (staff/admin only)
  router.post("/send", ...requireStaff, async (request, response) => {
    const { value, errors } = validateNotificationInput(request.body);
    if (errors.length > 0) {
      return response.status(400).json({ error: errors[0], details: errors });
    }

    try {
      const result = await notificationService.sendNotification(value, {
        supabase: request.auth.supabase,
      });
      return response.status(201).json(result);
    } catch (error) {
      console.error("Notification send failed:", error?.code || error?.name);
      return response.status(500).json({ error: "Notification could not be sent." });
    }
  });

  // Trigger renewal reminders for active memberships due soon (staff/admin or scheduler)
  router.post("/renewal-reminders", ...requireStaff, async (request, response) => {
    const rawDays = request.body?.daysAhead ?? 7;
    const daysAhead = Number(rawDays);
    if (!Number.isInteger(daysAhead) || daysAhead < 1 || daysAhead > 90) {
      return response.status(400).json({ error: "daysAhead must be an integer between 1 and 90." });
    }

    const rawChannel = request.body?.channel ?? "in_app";
    const channel = typeof rawChannel === "string" ? rawChannel.trim().toLowerCase() : "";
    if (!NOTIFICATION_CHANNELS.includes(channel)) {
      return response.status(400).json({
        error: `channel must be one of: ${NOTIFICATION_CHANNELS.join(", ")}.`,
      });
    }

    try {
      const summary = await notificationService.sendRenewalReminders({
        supabase: request.auth.supabase,
        daysAhead,
        channel,
      });
      return response.json(summary);
    } catch (error) {
      console.error("Renewal reminder run failed:", error?.code || error?.name);
      return response.status(500).json({ error: "Renewal reminders could not be processed." });
    }
  });

  return router;
}

const defaultRouter = createNotificationRoutes(undefined, { autoSubscribe: false });
export default defaultRouter;
