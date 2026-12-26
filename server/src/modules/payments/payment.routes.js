import { Router } from "express";

const router = Router();

router.post("/", (_request, response) => {
  response.status(501).json({ error: "Sandbox/mock payment adapter is not implemented yet." });
});

export default router;
