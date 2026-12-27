import { Router } from "express";
import { createAuthMiddleware } from "../auth/auth.middleware.js";
import {
  buildMembershipReport,
  generateMembershipReportExcel,
  generateMembershipReportPdf,
  validateReportFilters,
} from "./report.service.js";

async function fetchReportData(supabase) {
  const [membershipsResult, applicationsResult, paymentsResult] = await Promise.all([
    supabase
      .from("memberships")
      .select("id, member_id, plan_id, status, fee_amount, currency, start_date, end_date, renewal_due_date, grace_until, created_at, plan:membership_plans(code, name), profile:profiles(full_name, phone)")
      .order("created_at", { ascending: false }),
    supabase
      .from("membership_applications")
      .select("id, member_id, requested_plan, status, created_at"),
    supabase
      .from("payments")
      .select("id, membership_id, member_id, amount, currency, provider, payment_method, status, transaction_ref, paid_at, created_at")
      .order("created_at", { ascending: false }),
  ]);

  if (membershipsResult.error) throw membershipsResult.error;
  if (applicationsResult.error) throw applicationsResult.error;
  if (paymentsResult.error) throw paymentsResult.error;

  return {
    memberships: membershipsResult.data || [],
    applications: applicationsResult.data || [],
    payments: paymentsResult.data || [],
  };
}

export function createReportRoutes(authMiddleware = createAuthMiddleware()) {
  const router = Router();
  const requireStaff = [
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
  ];

  // Dashboard KPI summary endpoint (JSON)
  router.get("/summary", ...requireStaff, async (request, response) => {
    const { filters, errors } = validateReportFilters(request.query);
    if (errors.length > 0) {
      return response.status(400).json({ error: errors[0], details: errors });
    }

    try {
      const data = await fetchReportData(request.auth.supabase);
      const report = buildMembershipReport({ ...data, filters });
      return response.json({
        generatedAt: report.generatedAt,
        filters: report.filters,
        summary: report.summary,
      });
    } catch (error) {
      console.error("Could not generate report summary:", error?.code || error?.name);
      return response.status(500).json({ error: "Report summary could not be generated." });
    }
  });

  // Filtered membership & fee report with JSON, PDF, or Excel (.xlsx) export
  router.get("/memberships", ...requireStaff, async (request, response) => {
    const { filters, errors } = validateReportFilters(request.query);
    if (errors.length > 0) {
      return response.status(400).json({ error: errors[0], details: errors });
    }

    try {
      const data = await fetchReportData(request.auth.supabase);
      const report = buildMembershipReport({ ...data, filters });

      if (filters.format === "pdf") {
        const pdfBuffer = await generateMembershipReportPdf(report);
        response.setHeader("Content-Type", "application/pdf");
        response.setHeader("Content-Disposition", 'attachment; filename="membership-report.pdf"');
        return response.send(pdfBuffer);
      }

      if (filters.format === "xlsx") {
        const excelBuffer = await generateMembershipReportExcel(report);
        response.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        );
        response.setHeader("Content-Disposition", 'attachment; filename="membership-report.xlsx"');
        return response.send(excelBuffer);
      }

      return response.json(report);
    } catch (error) {
      console.error("Could not generate membership report:", error?.code || error?.name);
      return response.status(500).json({ error: "Membership report could not be generated." });
    }
  });

  return router;
}

const defaultRouter = createReportRoutes();
export default defaultRouter;
