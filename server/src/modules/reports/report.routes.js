import { Router } from "express";

const router = Router();

router.get("/memberships", (_request, response) => {
  response.status(501).json({ error: "Membership reports are not implemented yet." });
});

export default router;
