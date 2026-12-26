import { Router } from "express";

const router = Router();

router.get("/", (_request, response) => {
  response.status(501).json({ error: "Membership plan listing is not implemented yet." });
});

export default router;
