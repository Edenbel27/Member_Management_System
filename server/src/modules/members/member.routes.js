import { Router } from "express";
import { createAuthMiddleware } from "../auth/auth.middleware.js";

export function createMemberRoutes(authMiddleware = createAuthMiddleware()) {
  const router = Router();

  router.post("/", authMiddleware.requireAuth, async (request, response) => {
    const { requestedPlan } = request.body || {};
    const allowedPlans = ["monthly", "quarterly", "annual"];

    if (request.auth.profile.role !== "member") {
      return response.status(403).json({ error: "Only member accounts can apply for membership." });
    }
    if (!allowedPlans.includes(requestedPlan)) {
      return response.status(400).json({
        error: "Choose a monthly, quarterly, or annual membership term.",
      });
    }

    try {
      const { data, error } = await request.auth.supabase
        .from("membership_applications")
        .insert({
          member_id: request.auth.user.id,
          requested_plan: requestedPlan,
        })
        .select("id, requested_plan, status, created_at")
        .single();

      if (error) {
        if (error.code === "23505") {
          return response.status(409).json({
            error: "You already have an application awaiting staff review.",
          });
        }
        console.error("Could not save membership application:", error.code);
        return response.status(500).json({ error: "Your application could not be saved." });
      }
      return response.status(201).json(data);
    } catch (error) {
      console.error("Membership application request failed:", error.name);
      return response.status(502).json({ error: "The membership service is unavailable." });
    }
  });

  router.get("/", authMiddleware.requireAuth, async (request, response) => {
    try {
      const { data, error } = await request.auth.supabase
        .from("membership_applications")
        .select("id, member_id, requested_plan, status, created_at, profile:profiles!membership_applications_member_id_fkey(full_name, phone)")
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Could not load membership applications:", error.code);
        return response.status(500).json({ error: "Membership applications could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Membership application lookup failed:", error.name);
      return response.status(502).json({ error: "The membership service is unavailable." });
    }
  });

  return router;
}

