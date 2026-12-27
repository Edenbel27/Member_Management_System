import { Router } from "express";
import { createSupabaseClient } from "../../config/supabase.js";
import { createAuthMiddleware } from "../auth/auth.middleware.js";
import {
  PLAN_COLUMNS,
  calculateMembershipSchedule,
  findPlanByIdOrCode,
  parseDateUtc,
  validateCreatePlanInput,
  validateUpdatePlanInput,
} from "./plan.service.js";

function handleClientCreation(createClient, response) {
  try {
    return createClient();
  } catch (error) {
    if (error.message.includes("SUPABASE_URL")) {
      response.status(503).json({ error: "Database access is not configured on the server." });
      return null;
    }
    console.error("Could not initialize database client.");
    response.status(500).json({ error: "Membership plans service could not be initialized." });
    return null;
  }
}

export function createPlanRoutes(
  authMiddleware = createAuthMiddleware(),
  { createClient = createSupabaseClient } = {},
) {
  const router = Router();

  function maybeRequireStaffForInactive(request, response, next) {
    if (request.query.includeInactive === "true") {
      return authMiddleware.requireAuth(request, response, () => {
        authMiddleware.requireRole("staff", "admin")(request, response, next);
      });
    }
    return next();
  }

  router.get("/", maybeRequireStaffForInactive, async (request, response) => {
    const includeInactive = request.query.includeInactive === "true";
    const supabase = request.auth?.supabase || handleClientCreation(createClient, response);
    if (!supabase) {
      return undefined;
    }

    try {
      let query = supabase
        .from("membership_plans")
        .select(PLAN_COLUMNS)
        .order("duration_days", { ascending: true });

      if (!includeInactive) {
        query = query.eq("is_active", true);
      }

      const { data, error } = await query;
      if (error) {
        console.error("Could not load membership plans:", error.code);
        return response.status(500).json({ error: "Membership plans could not be loaded." });
      }
      return response.json(data);
    } catch (error) {
      console.error("Membership plan lookup failed:", error.name);
      return response.status(502).json({ error: "The membership plans service is unavailable." });
    }
  });

  router.get("/:planId/fee-quote", async (request, response) => {
    const supabase = handleClientCreation(createClient, response);
    if (!supabase) {
      return undefined;
    }

    const startDateRaw = request.query.startDate;
    const startDate = parseDateUtc(startDateRaw);
    if (!startDate) {
      return response.status(400).json({ error: "startDate must be a valid YYYY-MM-DD date." });
    }

    try {
      const { data: plan, error } = await findPlanByIdOrCode(supabase, request.params.planId);
      if (error) {
        console.error("Could not load membership plan for fee quote:", error.code);
        return response.status(500).json({ error: "Membership plan could not be loaded." });
      }
      if (!plan) {
        return response.status(404).json({ error: "Membership plan not found." });
      }
      if (!plan.is_active) {
        return response.status(400).json({ error: "Cannot calculate a fee quote for an inactive plan." });
      }

      const schedule = calculateMembershipSchedule(plan, startDate);
      return response.json({
        plan,
        ...schedule,
      });
    } catch (error) {
      console.error("Fee quote request failed:", error.name);
      return response.status(502).json({ error: "The membership plans service is unavailable." });
    }
  });

  router.get("/:planId", async (request, response) => {
    const supabase = handleClientCreation(createClient, response);
    if (!supabase) {
      return undefined;
    }

    try {
      const { data: plan, error } = await findPlanByIdOrCode(supabase, request.params.planId);
      if (error) {
        console.error("Could not load membership plan:", error.code);
        return response.status(500).json({ error: "Membership plan could not be loaded." });
      }
      if (!plan) {
        return response.status(404).json({ error: "Membership plan not found." });
      }
      return response.json(plan);
    } catch (error) {
      console.error("Membership plan lookup failed:", error.name);
      return response.status(502).json({ error: "The membership plans service is unavailable." });
    }
  });

  router.post(
    "/",
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
    async (request, response) => {
      const { value, errors } = validateCreatePlanInput(request.body);
      if (errors.length > 0) {
        return response.status(400).json({ error: errors[0], details: errors });
      }

      try {
        const { data, error } = await request.auth.supabase
          .from("membership_plans")
          .insert({
            ...value,
            created_by: request.auth.user.id,
          })
          .select(PLAN_COLUMNS)
          .single();

        if (error) {
          if (error.code === "23505") {
            return response.status(409).json({ error: "A membership plan with this code already exists." });
          }
          console.error("Could not create membership plan:", error.code);
          return response.status(500).json({ error: "Membership plan could not be created." });
        }
        return response.status(201).json(data);
      } catch (error) {
        console.error("Membership plan creation failed:", error.name);
        return response.status(502).json({ error: "The membership plans service is unavailable." });
      }
    },
  );

  router.patch(
    "/:planId",
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
    async (request, response) => {
      const { value, errors } = validateUpdatePlanInput(request.body);
      if (errors.length > 0) {
        return response.status(400).json({ error: errors[0], details: errors });
      }

      try {
        const { data: existing, error: lookupError } = await findPlanByIdOrCode(
          request.auth.supabase,
          request.params.planId,
        );
        if (lookupError) {
          console.error("Could not look up membership plan:", lookupError.code);
          return response.status(500).json({ error: "Membership plan could not be loaded." });
        }
        if (!existing) {
          return response.status(404).json({ error: "Membership plan not found." });
        }

        const { data, error } = await request.auth.supabase
          .from("membership_plans")
          .update(value)
          .eq("id", existing.id)
          .select(PLAN_COLUMNS)
          .single();

        if (error) {
          console.error("Could not update membership plan:", error.code);
          return response.status(500).json({ error: "Membership plan could not be updated." });
        }
        return response.json(data);
      } catch (error) {
        console.error("Membership plan update failed:", error.name);
        return response.status(502).json({ error: "The membership plans service is unavailable." });
      }
    },
  );

  router.delete(
    "/:planId",
    authMiddleware.requireAuth,
    authMiddleware.requireRole("staff", "admin"),
    async (request, response) => {
      try {
        const { data: existing, error: lookupError } = await findPlanByIdOrCode(
          request.auth.supabase,
          request.params.planId,
        );
        if (lookupError) {
          console.error("Could not look up membership plan:", lookupError.code);
          return response.status(500).json({ error: "Membership plan could not be loaded." });
        }
        if (!existing) {
          return response.status(404).json({ error: "Membership plan not found." });
        }

        const { data, error } = await request.auth.supabase
          .from("membership_plans")
          .update({ is_active: false })
          .eq("id", existing.id)
          .select(PLAN_COLUMNS)
          .single();

        if (error) {
          console.error("Could not deactivate membership plan:", error.code);
          return response.status(500).json({ error: "Membership plan could not be deactivated." });
        }
        return response.json(data);
      } catch (error) {
        console.error("Membership plan deactivation failed:", error.name);
        return response.status(502).json({ error: "The membership plans service is unavailable." });
      }
    },
  );

  return router;
}

const defaultRouter = createPlanRoutes();
export default defaultRouter;
