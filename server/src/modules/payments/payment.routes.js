import { Router } from "express";
import { MEMBERSHIP_EVENTS, approvalEventBus } from "../approvals/approval.events.js";
import { createAuthMiddleware } from "../auth/auth.middleware.js";
import { isValidUuid } from "../plans/plan.service.js";
import {
  PAYMENT_COLUMNS,
  PAYMENT_STATUSES,
  createPaymentAdapter,
  generateTransactionRef,
  validatePaymentInput,
} from "./payment.adapter.js";

const PAYABLE_MEMBERSHIP_STATUSES = new Set(["active", "expired"]);

export function createPaymentRoutes(
  authMiddleware = createAuthMiddleware(),
  { eventBus = approvalEventBus, adapterFactory = createPaymentAdapter } = {},
) {
  const router = Router();
  const requireStaff = [
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
  ];

  // Record a sandbox/mock membership fee payment
  router.post("/", authMiddleware.requireAuth, async (request, response) => {
    const { value, errors } = validatePaymentInput(request.body);
    if (errors.length > 0) {
      return response.status(400).json({ error: errors[0], details: errors });
    }

    const supabase = request.auth.supabase;
    const isStaff = ["staff", "admin"].includes(request.auth.profile.role);

    try {
      // Idempotency replay check prevents accidental duplicate sandbox charges
      if (value.idempotencyKey) {
        const { data: existingPayment, error: idempError } = await supabase
          .from("payments")
          .select(PAYMENT_COLUMNS)
          .eq("idempotency_key", value.idempotencyKey)
          .maybeSingle();

        if (idempError) {
          console.error("Could not check payment idempotency key:", idempError.code);
          return response.status(500).json({ error: "Payment could not be processed." });
        }
        if (existingPayment) {
          return response.status(200).json({
            payment: existingPayment,
            sandbox: true,
            idempotentReplay: true,
          });
        }
      }

      // Fetch the authoritative membership fee from Dagmawit's memberships table
      const { data: membership, error: membershipError } = await supabase
        .from("memberships")
        .select("id, member_id, plan_id, status, fee_amount, currency, end_date")
        .eq("id", value.membershipId)
        .maybeSingle();

      if (membershipError) {
        console.error("Could not load membership for payment:", membershipError.code);
        return response.status(500).json({ error: "Membership could not be loaded." });
      }
      if (!membership) {
        return response.status(404).json({ error: "Membership not found." });
      }
      if (!isStaff && membership.member_id !== request.auth.user.id) {
        return response.status(403).json({ error: "You can only pay for your own membership." });
      }
      if (!PAYABLE_MEMBERSHIP_STATUSES.has(membership.status)) {
        return response.status(409).json({
          error: `Cannot pay for a membership with status '${membership.status}'.`,
        });
      }

      const transactionRef = generateTransactionRef(value.provider);
      const adapter = adapterFactory(value.provider);
      const chargeResult = await adapter.charge({
        amount: membership.fee_amount,
        currency: membership.currency,
        paymentMethod: value.paymentMethod,
        memberId: membership.member_id,
        membershipId: membership.id,
        transactionRef,
        simulateOutcome: value.simulateOutcome,
      });

      const { data: payment, error: insertError } = await supabase
        .from("payments")
        .insert({
          membership_id: membership.id,
          member_id: membership.member_id,
          amount: Number(Number(membership.fee_amount).toFixed(2)),
          currency: membership.currency,
          provider: value.provider,
          payment_method: value.paymentMethod,
          status: chargeResult.status,
          transaction_ref: transactionRef,
          idempotency_key: value.idempotencyKey,
          provider_response: chargeResult.providerResponse,
          failure_reason: chargeResult.failureReason,
          paid_at: chargeResult.paidAt,
          created_by: request.auth.user.id,
        })
        .select(PAYMENT_COLUMNS)
        .single();

      if (insertError) {
        if (insertError.code === "23505") {
          return response.status(409).json({
            error: "A payment with this reference or idempotency key already exists.",
          });
        }
        console.error("Could not save payment record:", insertError.code);
        return response.status(500).json({ error: "Payment record could not be saved." });
      }

      if (payment.status === "completed") {
        await eventBus.publish(MEMBERSHIP_EVENTS.FEE_PAID, {
          paymentId: payment.id,
          membershipId: payment.membership_id,
          memberId: payment.member_id,
          amount: payment.amount,
          currency: payment.currency,
          provider: payment.provider,
          paymentMethod: payment.payment_method,
          transactionRef: payment.transaction_ref,
          paidAt: payment.paid_at,
          sandbox: true,
        });
      }

      return response.status(201).json({ payment, sandbox: true });
    } catch (error) {
      console.error("Payment request failed:", error.name);
      return response.status(502).json({ error: "The payment service is unavailable." });
    }
  });

  // List payments (RLS: members see their own, staff/admin see all)
  router.get("/", authMiddleware.requireAuth, async (request, response) => {
    const statusFilter = typeof request.query.status === "string"
      ? request.query.status.trim().toLowerCase()
      : null;
    const membershipIdFilter = typeof request.query.membershipId === "string"
      ? request.query.membershipId.trim()
      : null;

    if (statusFilter && !PAYMENT_STATUSES.includes(statusFilter)) {
      return response.status(400).json({ error: "Invalid payment status filter." });
    }
    if (membershipIdFilter && !isValidUuid(membershipIdFilter)) {
      return response.status(400).json({ error: "Invalid membershipId filter." });
    }

    try {
      let query = request.auth.supabase
        .from("payments")
        .select(PAYMENT_COLUMNS)
        .order("created_at", { ascending: false });

      if (statusFilter) {
        query = query.eq("status", statusFilter);
      }
      if (membershipIdFilter) {
        query = query.eq("membership_id", membershipIdFilter);
      }

      const { data, error } = await query;
      if (error) {
        console.error("Could not load payments:", error.code);
        return response.status(500).json({ error: "Payments could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Payment listing failed:", error.name);
      return response.status(502).json({ error: "The payment service is unavailable." });
    }
  });

  // Get a single payment by UUID (RLS-scoped)
  router.get("/:paymentId", authMiddleware.requireAuth, async (request, response) => {
    const { paymentId } = request.params;
    if (!isValidUuid(paymentId)) {
      return response.status(400).json({ error: "Invalid payment ID format." });
    }

    try {
      const { data, error } = await request.auth.supabase
        .from("payments")
        .select(PAYMENT_COLUMNS)
        .eq("id", paymentId)
        .maybeSingle();

      if (error) {
        console.error("Could not load payment:", error.code);
        return response.status(500).json({ error: "Payment could not be loaded." });
      }
      if (!data) {
        return response.status(404).json({ error: "Payment not found." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Payment lookup failed:", error.name);
      return response.status(502).json({ error: "The payment service is unavailable." });
    }
  });

  // Refund a completed sandbox payment (staff/admin only)
  router.post("/:paymentId/refund", ...requireStaff, async (request, response) => {
    const { paymentId } = request.params;
    if (!isValidUuid(paymentId)) {
      return response.status(400).json({ error: "Invalid payment ID format." });
    }

    const reason = typeof request.body?.reason === "string"
      ? request.body.reason.trim().slice(0, 500)
      : "Sandbox refund requested by staff";

    try {
      const supabase = request.auth.supabase;
      const { data: payment, error: loadError } = await supabase
        .from("payments")
        .select(PAYMENT_COLUMNS)
        .eq("id", paymentId)
        .maybeSingle();

      if (loadError) {
        console.error("Could not load payment for refund:", loadError.code);
        return response.status(500).json({ error: "Payment could not be loaded." });
      }
      if (!payment) {
        return response.status(404).json({ error: "Payment not found." });
      }
      if (payment.status !== "completed") {
        return response.status(409).json({
          error: `Only completed payments can be refunded (current status: '${payment.status}').`,
        });
      }

      const adapter = adapterFactory(payment.provider);
      const refundResult = await adapter.refund({
        transactionRef: payment.transaction_ref,
        amount: payment.amount,
        currency: payment.currency,
      });

      const { data: updatedPayment, error: updateError } = await supabase
        .from("payments")
        .update({
          status: "refunded",
          failure_reason: reason || null,
          provider_response: {
            ...(payment.provider_response || {}),
            refund: refundResult.providerResponse,
          },
        })
        .eq("id", paymentId)
        .eq("status", "completed")
        .select(PAYMENT_COLUMNS)
        .maybeSingle();

      if (updateError) {
        console.error("Could not save payment refund:", updateError.code);
        return response.status(500).json({ error: "Payment refund could not be saved." });
      }
      if (!updatedPayment) {
        return response.status(409).json({
          error: "Payment status changed concurrently. Refresh and try again.",
        });
      }

      return response.json({ payment: updatedPayment, sandbox: true });
    } catch (error) {
      console.error("Payment refund failed:", error.name);
      return response.status(502).json({ error: "The payment service is unavailable." });
    }
  });

  return router;
}

const defaultRouter = createPaymentRoutes();
export default defaultRouter;
