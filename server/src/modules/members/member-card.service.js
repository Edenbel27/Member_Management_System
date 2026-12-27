import { randomBytes } from "node:crypto";
import { Router } from "express";
import QRCode from "qrcode";
import { createAuthMiddleware } from "../auth/auth.middleware.js";
import { isValidUuid } from "../plans/plan.service.js";

const CARD_COLUMNS = "id, membership_id, member_id, card_number, qr_token, status, issued_at, expires_on, updated_at";

export function generateCardNumber(date = new Date()) {
  const year = date.getUTCFullYear();
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `GYM-${year}-${suffix}`;
}

export function generateQrToken() {
  return randomBytes(16).toString("hex");
}

/**
 * Generates a privacy-safe QR payload (no phone, email, or secret keys)
 * plus scannable PNG Data URL and SVG representations using the `qrcode` library.
 */
export async function createMemberCard(membership, options = {}) {
  if (!membership || !membership.id || !membership.member_id) {
    throw new Error("A valid membership record is required to generate a member card.");
  }

  const cardNumber = options.cardNumber || membership.card_number || generateCardNumber();
  const qrToken = options.qrToken || membership.qr_token || generateQrToken();
  const issuedAt = options.issuedAt || membership.issued_at || new Date().toISOString();
  const expiresOn = options.expiresOn || membership.expires_on || membership.end_date;
  const cardStatus = options.status || membership.card_status || "active";
  const membershipStatus = membership.status || "active";

  const qrPayload = Object.freeze({
    v: 1,
    cardNumber,
    memberId: membership.member_id,
    membershipId: membership.id,
    token: qrToken,
    expiresOn,
  });

  const encodedPayload = JSON.stringify(qrPayload);
  const qrDataUrl = await QRCode.toDataURL(encodedPayload, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 240,
  });
  const qrSvg = await QRCode.toString(encodedPayload, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
  });

  return {
    cardNumber,
    memberId: membership.member_id,
    membershipId: membership.id,
    fullName: options.fullName || membership.profile?.full_name || null,
    planCode: options.planCode || membership.plan?.code || null,
    planName: options.planName || membership.plan?.name || null,
    status: cardStatus,
    membershipStatus,
    isActive: cardStatus === "active" && membershipStatus === "active",
    issuedAt,
    expiresOn,
    qrToken,
    qrPayload,
    qrDataUrl,
    qrSvg,
  };
}

/**
 * Mounted at /api/members in server/src/app.js so Eden B's member.routes.js
 * stays untouched. Exposes GET /api/members/:memberId/card.
 */
export function createMemberCardRoutes(authMiddleware = createAuthMiddleware()) {
  const router = Router();

  router.get("/:memberId/card", authMiddleware.requireAuth, async (request, response) => {
    const { memberId } = request.params;
    if (!isValidUuid(memberId)) {
      return response.status(400).json({ error: "Invalid member ID format." });
    }

    const isStaff = ["staff", "admin"].includes(request.auth.profile.role);
    if (!isStaff && request.auth.user.id !== memberId) {
      return response.status(403).json({ error: "You can only access your own digital member card." });
    }

    try {
      const supabase = request.auth.supabase;

      // Load member's memberships (prefer an active one, otherwise the newest record)
      const { data: memberships, error: membershipError } = await supabase
        .from("memberships")
        .select("id, member_id, plan_id, status, start_date, end_date, plan:membership_plans(code, name)")
        .eq("member_id", memberId)
        .order("created_at", { ascending: false });

      if (membershipError) {
        console.error("Could not load membership for card:", membershipError.code);
        return response.status(500).json({ error: "Member card could not be generated." });
      }
      if (!memberships || memberships.length === 0) {
        return response.status(404).json({
          error: "No approved membership found for this member.",
        });
      }

      const selectedMembership = memberships.find((m) => m.status === "active") || memberships[0];

      // Load profile name for display on the digital ID card
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", memberId)
        .maybeSingle();

      // Check for an existing issued card
      const { data: existingCard, error: cardLookupError } = await supabase
        .from("member_cards")
        .select(CARD_COLUMNS)
        .eq("member_id", memberId)
        .maybeSingle();

      if (cardLookupError) {
        console.error("Could not load member card record:", cardLookupError.code);
        return response.status(500).json({ error: "Member card could not be loaded." });
      }

      let cardRecord = existingCard;
      if (!cardRecord) {
        if (selectedMembership.status !== "active") {
          return response.status(409).json({
            error: `Cannot issue a digital member card for a '${selectedMembership.status}' membership.`,
          });
        }

        const { data: createdCard, error: insertError } = await supabase
          .from("member_cards")
          .insert({
            membership_id: selectedMembership.id,
            member_id: memberId,
            card_number: generateCardNumber(),
            qr_token: generateQrToken(),
            status: "active",
            expires_on: selectedMembership.end_date,
          })
          .select(CARD_COLUMNS)
          .single();

        if (insertError) {
          console.error("Could not save issued member card:", insertError.code);
          return response.status(500).json({ error: "Member card could not be issued." });
        }
        cardRecord = createdCard;
      }

      const card = await createMemberCard(selectedMembership, {
        cardNumber: cardRecord.card_number,
        qrToken: cardRecord.qr_token,
        issuedAt: cardRecord.issued_at,
        expiresOn: selectedMembership.end_date || cardRecord.expires_on,
        status: cardRecord.status,
        fullName: profile?.full_name || null,
        planCode: selectedMembership.plan?.code || null,
        planName: selectedMembership.plan?.name || null,
      });

      if (request.query.format === "svg") {
        response.type("image/svg+xml");
        return response.send(card.qrSvg);
      }

      return response.json(card);
    } catch (error) {
      console.error("Member card request failed:", error.name);
      return response.status(502).json({ error: "The member card service is unavailable." });
    }
  });

  return router;
}
