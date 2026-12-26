import { Router } from "express";
import { createAuthMiddleware } from "./auth.middleware.js";

export function createAuthRoutes(authMiddleware = createAuthMiddleware()) {
  const router = Router();

  router.get("/me", authMiddleware.requireAuth, (request, response) => {
    response.json({
      id: request.auth.user.id,
      email: request.auth.user.email,
      ...request.auth.profile,
    });
  });

  router.get(
    "/staff",
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
    (_request, response) => {
      response.json({ authorized: true });
    },
  );

  return router;
}
