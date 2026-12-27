import cors from "cors";
import express from "express";
import { createApprovalRoutes } from "./modules/approvals/approval.routes.js";
import { createAuthMiddleware } from "./modules/auth/auth.middleware.js";
import { createAuthRoutes } from "./modules/auth/auth.routes.js";
import { createMemberCardRoutes } from "./modules/members/member-card.service.js";
import { createMemberRoutes } from "./modules/members/member.routes.js";
import { createNotificationRoutes } from "./modules/notifications/notification.routes.js";
import { createReportRoutes } from "./modules/reports/report.routes.js";
import { createPaymentRoutes } from "./modules/payments/payment.routes.js";
import { createPlanRoutes } from "./modules/plans/plan.routes.js";


export function createApp({ createClient, eventBus, notificationService } = {}) {
  const app = express();
  const authMiddleware = createAuthMiddleware(createClient);

  app.use(cors());
  app.use(express.json());

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.use("/api/auth", createAuthRoutes(authMiddleware));
  app.use("/api/members", createMemberRoutes(authMiddleware));
  app.use("/api/members", createMemberCardRoutes(authMiddleware));
  app.use("/api/plans", createPlanRoutes(authMiddleware, { createClient }));
  app.use("/api/approvals", createApprovalRoutes(authMiddleware, { eventBus }));
  app.use("/api/payments", createPaymentRoutes(authMiddleware, { eventBus }));

  app.use(
    "/api/notifications",
    createNotificationRoutes(authMiddleware, { eventBus, notificationService }),
  );
  app.use("/api/reports", createReportRoutes(authMiddleware));

  return app;
}

