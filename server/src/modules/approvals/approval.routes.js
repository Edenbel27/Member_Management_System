import { Router } from "express";

const router = Router();

router.patch("/:applicationId/review", (_request, response) => {
  response.status(501).json({ error: "Approval workflow is not implemented yet." });
});

export default router;
