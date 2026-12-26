import cors from "cors";
import express from "express";
import { createAuthMiddleware } from "./modules/auth/auth.middleware.js";
import { createAuthRoutes } from "./modules/auth/auth.routes.js";
import { createMemberRoutes } from "./modules/members/member.routes.js";

export function createApp({ createClient } = {}) {
  const app = express();
  const authMiddleware = createAuthMiddleware(createClient);

  app.use(cors());
  app.use(express.json());

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.use("/api/auth", createAuthRoutes(authMiddleware));
  app.use("/api/members", createMemberRoutes(authMiddleware));

  return app;
}

