import { Router } from "express";
import { createAuthMiddleware } from "../auth/auth.middleware.js";
import {
  calculateMembershipSchedule,
  calculateRenewalSchedule,
  findPlanByIdOrCode,
  formatDateUtc,
  isValidUuid,
  parseDateUtc,
} from "../plans/plan.service.js";
import { MEMBERSHIP_EVENTS, approvalEventBus } from "./approval.events.js";
import {
  APPLICATION_COLUMNS,
  APPLICATION_STATUSES,
  HISTORY_COLUMNS,
  MEMBERSHIP_COLUMNS,
  MEMBERSHIP_STATUSES,
  canTransitionApplication,
  canTransitionMembership,
  resolveReviewAction,
  validateTextNote,
} from "./approval.service.js";

async function recordHistory(supabase, entry) {
  const { data, error } = await supabase
    .from("membership_status_history")
    .insert(entry)
    .select(HISTORY_COLUMNS)
    .single();

  if (error) {
    console.error("Could not record membership status history:", error.code);
    return { data: null, error };
  }
  return { data, error: null };
}

export function createApprovalRoutes(
  authMiddleware = createAuthMiddleware(),
  { eventBus = approvalEventBus } = {},
) {
  const router = Router();
  const requireStaff = [
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
  ];

  // List applications awaiting review (or filtered by status)
  router.get("/pending", ...requireStaff, async (request, response) => {
    const requestedStatus = typeof request.query.status === "string"
      ? request.query.status.trim().toLowerCase()
      : null;

    if (requestedStatus && !APPLICATION_STATUSES.includes(requestedStatus)) {
      return response.status(400).json({ error: "Invalid application status filter." });
    }

    try {
      let query = request.auth.supabase
        .from("membership_applications")
        .select(`${APPLICATION_COLUMNS}, profile:profiles!membership_applications_member_id_fkey(full_name, phone)`)
        .order("created_at", { ascending: true });

      if (requestedStatus) {
        query = query.eq("status", requestedStatus);
      } else {
        query = query.in("status", ["pending", "changes_requested"]);
      }

      const { data, error } = await query;
      if (error) {
        console.error("Could not load pending applications:", error.code);
        return response.status(500).json({ error: "Pending applications could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Pending applications lookup failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // Review a membership application: approve, reject, or request changes
  router.patch("/:applicationId/review", ...requireStaff, async (request, response) => {
    const { applicationId } = request.params;
    if (!isValidUuid(applicationId)) {
      return response.status(400).json({ error: "Invalid application ID format." });
    }

    const { action, newStatus, error: decisionError } = resolveReviewAction(request.body);
    if (decisionError) {
      return response.status(400).json({ error: decisionError });
    }

    const rawNotes = request.body?.notes ?? request.body?.reason ?? request.body?.reviewNotes;
    const notesRequired = action === "reject" || action === "request_changes";
    const { value: reviewNotes, error: notesError } = validateTextNote(rawNotes, {
      required: notesRequired,
      maxLength: 1000,
      label: action === "reject" ? "Rejection reason" : "Review notes",
    });
    if (notesError) {
      return response.status(400).json({ error: notesError });
    }

    const startDate = parseDateUtc(request.body?.startDate);
    if (!startDate) {
      return response.status(400).json({ error: "startDate must be a valid YYYY-MM-DD date." });
    }

    try {
      const supabase = request.auth.supabase;
      const { data: application, error: loadError } = await supabase
        .from("membership_applications")
        .select(APPLICATION_COLUMNS)
        .eq("id", applicationId)
        .maybeSingle();

      if (loadError) {
        console.error("Could not load application for review:", loadError.code);
        return response.status(500).json({ error: "Membership application could not be loaded." });
      }
      if (!application) {
        return response.status(404).json({ error: "Membership application not found." });
      }
      if (!canTransitionApplication(application.status, action)) {
        return response.status(409).json({
          error: `Cannot ${action.replace("_", " ")} an application that is already '${application.status}'.`,
        });
      }

      // Resolve and validate the plan BEFORE updating the application on approval.
      let selectedPlan = null;
      let schedule = null;
      if (action === "approve") {
        const planIdentifier = request.body?.planId
          || request.body?.planCode
          || application.requested_plan;

        const { data: plan, error: planError } = await findPlanByIdOrCode(supabase, planIdentifier);
        if (planError) {
          console.error("Could not load plan for approval:", planError.code);
          return response.status(500).json({ error: "Membership plan could not be loaded." });
        }
        if (!plan) {
          return response.status(404).json({
            error: `Membership plan '${planIdentifier}' was not found.`,
          });
        }
        if (!plan.is_active) {
          return response.status(400).json({
            error: `Membership plan '${plan.code}' is inactive and cannot be assigned.`,
          });
        }

        selectedPlan = plan;
        schedule = calculateMembershipSchedule(plan, startDate);
      }

      const reviewedAt = new Date().toISOString();
      const { data: updatedApplication, error: updateError } = await supabase
        .from("membership_applications")
        .update({
          status: newStatus,
          reviewed_by: request.auth.user.id,
          reviewed_at: reviewedAt,
          review_notes: reviewNotes,
        })
        .eq("id", applicationId)
        .eq("status", application.status)
        .select(APPLICATION_COLUMNS)
        .maybeSingle();

      if (updateError) {
        console.error("Could not update membership application:", updateError.code);
        return response.status(500).json({ error: "Application review could not be saved." });
      }
      if (!updatedApplication) {
        return response.status(409).json({
          error: "Application status changed concurrently. Refresh and try again.",
        });
      }

      let membership = null;
      if (action === "approve" && selectedPlan && schedule) {
        const { data: createdMembership, error: membershipError } = await supabase
          .from("memberships")
          .insert({
            member_id: application.member_id,
            application_id: application.id,
            plan_id: selectedPlan.id,
            status: "active",
            fee_amount: schedule.feeAmount,
            currency: schedule.currency,
            start_date: schedule.startDate,
            end_date: schedule.endDate,
            renewal_due_date: schedule.renewalDueDate,
            grace_until: schedule.graceUntil,
          })
          .select(MEMBERSHIP_COLUMNS)
          .single();

        if (membershipError) {
          console.error("Could not create membership after approval:", membershipError.code);
          // Best-effort rollback so the application is not stuck approved without a membership.
          await supabase
            .from("membership_applications")
            .update({
              status: application.status,
              reviewed_by: application.reviewed_by,
              reviewed_at: application.reviewed_at,
              review_notes: application.review_notes,
            })
            .eq("id", applicationId)
            .eq("status", "approved");

          if (membershipError.code === "23505") {
            return response.status(409).json({ error: "A membership already exists for this application." });
          }
          return response.status(500).json({ error: "Membership record could not be created." });
        }

        membership = createdMembership;
      }

      const { data: historyEntry } = await recordHistory(supabase, {
        entity_type: "application",
        application_id: application.id,
        membership_id: membership?.id || null,
        previous_status: application.status,
        new_status: newStatus,
        action,
        reason: reviewNotes,
        acted_by: request.auth.user.id,
        metadata: selectedPlan && schedule
          ? {
            plan_id: selectedPlan.id,
            plan_code: selectedPlan.code,
            fee_amount: schedule.feeAmount,
            currency: schedule.currency,
            start_date: schedule.startDate,
            end_date: schedule.endDate,
          }
          : {},
      });

      if (action === "approve" && membership && selectedPlan && schedule) {
        await eventBus.publish(MEMBERSHIP_EVENTS.MEMBER_APPROVED, {
          applicationId: updatedApplication.id,
          membershipId: membership.id,
          memberId: updatedApplication.member_id,
          planId: selectedPlan.id,
          planCode: selectedPlan.code,
          feeAmount: schedule.feeAmount,
          currency: schedule.currency,
          startDate: schedule.startDate,
          endDate: schedule.endDate,
          renewalDueDate: schedule.renewalDueDate,
          graceUntil: schedule.graceUntil,
          reviewedBy: request.auth.user.id,
        });
      } else if (action === "reject") {
        await eventBus.publish(MEMBERSHIP_EVENTS.APPLICATION_REJECTED, {
          applicationId: updatedApplication.id,
          memberId: updatedApplication.member_id,
          requestedPlan: updatedApplication.requested_plan,
          reason: reviewNotes,
          reviewedBy: request.auth.user.id,
        });
      } else if (action === "request_changes") {
        await eventBus.publish(MEMBERSHIP_EVENTS.APPLICATION_CHANGES_REQUESTED, {
          applicationId: updatedApplication.id,
          memberId: updatedApplication.member_id,
          requestedPlan: updatedApplication.requested_plan,
          notes: reviewNotes,
          reviewedBy: request.auth.user.id,
        });
      }

      return response.json({
        application: updatedApplication,
        membership,
        historyEntry,
      });
    } catch (error) {
      console.error("Application review failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // List memberships (RLS: members see their own, staff/admin see all)
  router.get("/memberships", authMiddleware.requireAuth, async (request, response) => {
    const statusFilter = typeof request.query.status === "string"
      ? request.query.status.trim().toLowerCase()
      : null;

    if (statusFilter && !MEMBERSHIP_STATUSES.includes(statusFilter)) {
      return response.status(400).json({ error: "Invalid membership status filter." });
    }

    try {
      let query = request.auth.supabase
        .from("memberships")
        .select(`${MEMBERSHIP_COLUMNS}, plan:membership_plans(code, name, duration_days)`)
        .order("created_at", { ascending: false });

      if (statusFilter) {
        query = query.eq("status", statusFilter);
      }

      const { data, error } = await query;
      if (error) {
        console.error("Could not load memberships:", error.code);
        return response.status(500).json({ error: "Memberships could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Memberships lookup failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // Renew an active or expired membership
  router.post("/memberships/:membershipId/renew", ...requireStaff, async (request, response) => {
    const { membershipId } = request.params;
    if (!isValidUuid(membershipId)) {
      return response.status(400).json({ error: "Invalid membership ID format." });
    }

    const { value: notes, error: notesError } = validateTextNote(
      request.body?.notes ?? request.body?.reason,
      { required: false, maxLength: 1000, label: "Renewal notes" },
    );
    if (notesError) {
      return response.status(400).json({ error: notesError });
    }

    try {
      const supabase = request.auth.supabase;
      const { data: membership, error: loadError } = await supabase
        .from("memberships")
        .select(MEMBERSHIP_COLUMNS)
        .eq("id", membershipId)
        .maybeSingle();

      if (loadError) {
        console.error("Could not load membership for renewal:", loadError.code);
        return response.status(500).json({ error: "Membership could not be loaded." });
      }
      if (!membership) {
        return response.status(404).json({ error: "Membership not found." });
      }
      if (!canTransitionMembership(membership.status, "renew")) {
        return response.status(409).json({
          error: `Cannot renew a membership with status '${membership.status}'.`,
        });
      }

      const planIdentifier = request.body?.planId
        || request.body?.planCode
        || membership.plan_id;

      const { data: plan, error: planError } = await findPlanByIdOrCode(supabase, planIdentifier);
      if (planError) {
        console.error("Could not load plan for renewal:", planError.code);
        return response.status(500).json({ error: "Membership plan could not be loaded." });
      }
      if (!plan) {
        return response.status(404).json({ error: "Membership plan not found." });
      }
      if (!plan.is_active) {
        return response.status(400).json({ error: `Membership plan '${plan.code}' is inactive.` });
      }

      const schedule = calculateRenewalSchedule(membership, plan);
      const renewedAt = new Date().toISOString();

      const { data: updatedMembership, error: updateError } = await supabase
        .from("memberships")
        .update({
          plan_id: plan.id,
          status: "active",
          fee_amount: schedule.feeAmount,
          currency: schedule.currency,
          end_date: schedule.endDate,
          renewal_due_date: schedule.renewalDueDate,
          grace_until: schedule.graceUntil,
          last_renewed_at: renewedAt,
        })
        .eq("id", membershipId)
        .eq("status", membership.status)
        .select(MEMBERSHIP_COLUMNS)
        .maybeSingle();

      if (updateError) {
        console.error("Could not renew membership:", updateError.code);
        return response.status(500).json({ error: "Membership renewal could not be saved." });
      }
      if (!updatedMembership) {
        return response.status(409).json({
          error: "Membership status changed concurrently. Refresh and try again.",
        });
      }

      const { data: historyEntry } = await recordHistory(supabase, {
        entity_type: "membership",
        application_id: membership.application_id,
        membership_id: membership.id,
        previous_status: membership.status,
        new_status: "active",
        action: "renew",
        reason: notes,
        acted_by: request.auth.user.id,
        metadata: {
          plan_id: plan.id,
          plan_code: plan.code,
          fee_amount: schedule.feeAmount,
          currency: schedule.currency,
          previous_end_date: membership.end_date,
          new_end_date: schedule.endDate,
        },
      });

      await eventBus.publish(MEMBERSHIP_EVENTS.MEMBER_RENEWED, {
        membershipId: updatedMembership.id,
        memberId: updatedMembership.member_id,
        planId: plan.id,
        planCode: plan.code,
        feeAmount: schedule.feeAmount,
        currency: schedule.currency,
        previousEndDate: membership.end_date,
        endDate: schedule.endDate,
        renewalDueDate: schedule.renewalDueDate,
        graceUntil: schedule.graceUntil,
        renewedBy: request.auth.user.id,
      });

      return response.json({ membership: updatedMembership, historyEntry });
    } catch (error) {
      console.error("Membership renewal failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // Suspend an active membership
  router.patch("/memberships/:membershipId/suspend", ...requireStaff, async (request, response) => {
    const { membershipId } = request.params;
    if (!isValidUuid(membershipId)) {
      return response.status(400).json({ error: "Invalid membership ID format." });
    }

    const { value: reason, error: reasonError } = validateTextNote(
      request.body?.reason ?? request.body?.notes,
      { required: true, maxLength: 500, label: "Suspension reason" },
    );
    if (reasonError) {
      return response.status(400).json({ error: reasonError });
    }

    try {
      const supabase = request.auth.supabase;
      const { data: membership, error: loadError } = await supabase
        .from("memberships")
        .select(MEMBERSHIP_COLUMNS)
        .eq("id", membershipId)
        .maybeSingle();

      if (loadError) {
        console.error("Could not load membership for suspension:", loadError.code);
        return response.status(500).json({ error: "Membership could not be loaded." });
      }
      if (!membership) {
        return response.status(404).json({ error: "Membership not found." });
      }
      if (!canTransitionMembership(membership.status, "suspend")) {
        return response.status(409).json({
          error: `Cannot suspend a membership with status '${membership.status}'.`,
        });
      }

      const suspendedAt = new Date().toISOString();
      const { data: updatedMembership, error: updateError } = await supabase
        .from("memberships")
        .update({
          status: "suspended",
          suspended_at: suspendedAt,
          suspension_reason: reason,
        })
        .eq("id", membershipId)
        .eq("status", membership.status)
        .select(MEMBERSHIP_COLUMNS)
        .maybeSingle();

      if (updateError) {
        console.error("Could not suspend membership:", updateError.code);
        return response.status(500).json({ error: "Membership suspension could not be saved." });
      }
      if (!updatedMembership) {
        return response.status(409).json({
          error: "Membership status changed concurrently. Refresh and try again.",
        });
      }

      const { data: historyEntry } = await recordHistory(supabase, {
        entity_type: "membership",
        application_id: membership.application_id,
        membership_id: membership.id,
        previous_status: membership.status,
        new_status: "suspended",
        action: "suspend",
        reason,
        acted_by: request.auth.user.id,
        metadata: {},
      });

      await eventBus.publish(MEMBERSHIP_EVENTS.MEMBER_SUSPENDED, {
        membershipId: updatedMembership.id,
        memberId: updatedMembership.member_id,
        reason,
        suspendedAt,
        actedBy: request.auth.user.id,
      });

      return response.json({ membership: updatedMembership, historyEntry });
    } catch (error) {
      console.error("Membership suspension failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // Reactivate a suspended membership whose end date has not passed
  router.patch("/memberships/:membershipId/reactivate", ...requireStaff, async (request, response) => {
    const { membershipId } = request.params;
    if (!isValidUuid(membershipId)) {
      return response.status(400).json({ error: "Invalid membership ID format." });
    }

    const { value: notes, error: notesError } = validateTextNote(
      request.body?.notes ?? request.body?.reason,
      { required: false, maxLength: 1000, label: "Reactivation notes" },
    );
    if (notesError) {
      return response.status(400).json({ error: notesError });
    }

    try {
      const supabase = request.auth.supabase;
      const { data: membership, error: loadError } = await supabase
        .from("memberships")
        .select(MEMBERSHIP_COLUMNS)
        .eq("id", membershipId)
        .maybeSingle();

      if (loadError) {
        console.error("Could not load membership for reactivation:", loadError.code);
        return response.status(500).json({ error: "Membership could not be loaded." });
      }
      if (!membership) {
        return response.status(404).json({ error: "Membership not found." });
      }
      if (!canTransitionMembership(membership.status, "reactivate")) {
        return response.status(409).json({
          error: `Cannot reactivate a membership with status '${membership.status}'.`,
        });
      }

      const todayStr = formatDateUtc(new Date());
      if (membership.end_date < todayStr) {
        return response.status(409).json({
          error: "This membership has already expired. Renew it instead of reactivating.",
        });
      }

      const { data: updatedMembership, error: updateError } = await supabase
        .from("memberships")
        .update({
          status: "active",
          suspended_at: null,
          suspension_reason: null,
        })
        .eq("id", membershipId)
        .eq("status", membership.status)
        .select(MEMBERSHIP_COLUMNS)
        .maybeSingle();

      if (updateError) {
        console.error("Could not reactivate membership:", updateError.code);
        return response.status(500).json({ error: "Membership reactivation could not be saved." });
      }
      if (!updatedMembership) {
        return response.status(409).json({
          error: "Membership status changed concurrently. Refresh and try again.",
        });
      }

      const { data: historyEntry } = await recordHistory(supabase, {
        entity_type: "membership",
        application_id: membership.application_id,
        membership_id: membership.id,
        previous_status: membership.status,
        new_status: "active",
        action: "reactivate",
        reason: notes,
        acted_by: request.auth.user.id,
        metadata: {},
      });

      await eventBus.publish(MEMBERSHIP_EVENTS.MEMBER_REACTIVATED, {
        membershipId: updatedMembership.id,
        memberId: updatedMembership.member_id,
        notes,
        actedBy: request.auth.user.id,
      });

      return response.json({ membership: updatedMembership, historyEntry });
    } catch (error) {
      console.error("Membership reactivation failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // Exit (close) an active, expired, or suspended membership
  router.patch("/memberships/:membershipId/exit", ...requireStaff, async (request, response) => {
    const { membershipId } = request.params;
    if (!isValidUuid(membershipId)) {
      return response.status(400).json({ error: "Invalid membership ID format." });
    }

    const { value: reason, error: reasonError } = validateTextNote(
      request.body?.reason ?? request.body?.notes,
      { required: false, maxLength: 500, label: "Exit reason" },
    );
    if (reasonError) {
      return response.status(400).json({ error: reasonError });
    }

    try {
      const supabase = request.auth.supabase;
      const { data: membership, error: loadError } = await supabase
        .from("memberships")
        .select(MEMBERSHIP_COLUMNS)
        .eq("id", membershipId)
        .maybeSingle();

      if (loadError) {
        console.error("Could not load membership for exit:", loadError.code);
        return response.status(500).json({ error: "Membership could not be loaded." });
      }
      if (!membership) {
        return response.status(404).json({ error: "Membership not found." });
      }
      if (!canTransitionMembership(membership.status, "exit")) {
        return response.status(409).json({
          error: `Cannot exit a membership with status '${membership.status}'.`,
        });
      }

      const exitedAt = new Date().toISOString();
      const { data: updatedMembership, error: updateError } = await supabase
        .from("memberships")
        .update({
          status: "exited",
          exited_at: exitedAt,
          exit_reason: reason,
        })
        .eq("id", membershipId)
        .eq("status", membership.status)
        .select(MEMBERSHIP_COLUMNS)
        .maybeSingle();

      if (updateError) {
        console.error("Could not exit membership:", updateError.code);
        return response.status(500).json({ error: "Membership exit could not be saved." });
      }
      if (!updatedMembership) {
        return response.status(409).json({
          error: "Membership status changed concurrently. Refresh and try again.",
        });
      }

      const { data: historyEntry } = await recordHistory(supabase, {
        entity_type: "membership",
        application_id: membership.application_id,
        membership_id: membership.id,
        previous_status: membership.status,
        new_status: "exited",
        action: "exit",
        reason,
        acted_by: request.auth.user.id,
        metadata: {},
      });

      await eventBus.publish(MEMBERSHIP_EVENTS.MEMBER_EXITED, {
        membershipId: updatedMembership.id,
        memberId: updatedMembership.member_id,
        reason,
        exitedAt,
        actedBy: request.auth.user.id,
      });

      return response.json({ membership: updatedMembership, historyEntry });
    } catch (error) {
      console.error("Membership exit failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // View audit history for an application (RLS scopes access)
  router.get("/applications/:applicationId/history", authMiddleware.requireAuth, async (request, response) => {
    const { applicationId } = request.params;
    if (!isValidUuid(applicationId)) {
      return response.status(400).json({ error: "Invalid application ID format." });
    }

    try {
      const { data, error } = await request.auth.supabase
        .from("membership_status_history")
        .select(HISTORY_COLUMNS)
        .eq("application_id", applicationId)
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Could not load application history:", error.code);
        return response.status(500).json({ error: "Application history could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Application history lookup failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  // View audit history for a membership (RLS scopes access)
  router.get("/memberships/:membershipId/history", authMiddleware.requireAuth, async (request, response) => {
    const { membershipId } = request.params;
    if (!isValidUuid(membershipId)) {
      return response.status(400).json({ error: "Invalid membership ID format." });
    }

    try {
      const { data, error } = await request.auth.supabase
        .from("membership_status_history")
        .select(HISTORY_COLUMNS)
        .eq("membership_id", membershipId)
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Could not load membership history:", error.code);
        return response.status(500).json({ error: "Membership history could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Membership history lookup failed:", error.name);
      return response.status(502).json({ error: "The approval service is unavailable." });
    }
  });

  return router;
}

const defaultRouter = createApprovalRoutes();
export default defaultRouter;
