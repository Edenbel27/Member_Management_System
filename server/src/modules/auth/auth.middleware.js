import { createSupabaseClient } from "../../config/supabase.js";

export function createAuthMiddleware(createClient = createSupabaseClient) {
  async function requireAuth(request, response, next) {
    const authorization = request.get("authorization");
    const match = authorization?.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return response.status(401).json({ error: "Sign in to continue." });
    }

    let client;
    try {
      client = createClient(match[1]);
    } catch (error) {
      if (error.message.includes("SUPABASE_URL")) {
        return response.status(503).json({ error: "Authentication is not configured on the server." });
      }
      console.error("Could not initialize authentication client.");
      return response.status(500).json({ error: "Authentication could not be checked." });
    }

    try {
      const { data: userData, error: userError } = await client.auth.getUser(match[1]);
      if (userError || !userData.user) {
        return response.status(401).json({ error: "Your session is invalid or expired. Sign in again." });
      }

      const { data: profile, error: profileError } = await client
        .from("profiles")
        .select("id, full_name, phone, role")
        .eq("id", userData.user.id)
        .maybeSingle();

      if (profileError) {
        console.error("Could not load the authenticated user's profile:", profileError.code);
        return response.status(500).json({ error: "Your account profile could not be loaded." });
      }
      if (!profile) {
        return response.status(403).json({ error: "Your account profile is not set up." });
      }

      request.auth = {
        user: userData.user,
        profile,
        supabase: client,
      };
      return next();
    } catch (error) {
      console.error("Authentication request failed:", error.name);
      return response.status(500).json({ error: "Authentication could not be checked." });
    }
  }

  function requireRole(...allowedRoles) {
    return (request, response, next) => {
      if (!request.auth || !allowedRoles.includes(request.auth.profile.role)) {
        return response.status(403).json({ error: "You do not have permission to do this." });
      }
      return next();
    };
  }

  return { requireAuth, requireRole };
}
