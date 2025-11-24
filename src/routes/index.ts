import { Router } from "express";
import webhookRoutes from "./webhook";
import testRoutes from "./test";

const router = Router();

// WhatsApp webhook routes
router.use("/webhook", webhookRoutes);

// Test routes (for demo/development)
router.use("/test", testRoutes);

export default router;
