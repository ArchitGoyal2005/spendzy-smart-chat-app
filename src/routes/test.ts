import { Router, Request, Response } from "express";
import { handleMessage } from "../services/chatHandler";
import { clearContext } from "../services/context";

const router = Router();

// Test chat endpoint - for testing without WhatsApp
router.post("/chat", async (req: Request, res: Response) => {
  const { phone, message } = req.body;

  if (!phone || !message) {
    return res.status(400).json({
      error: "phone and message required",
      example: { phone: "919876543210", message: "500 ka grocery liya" },
    });
  }

  try {
    const response = await handleMessage(phone, message);
    res.json({
      success: true,
      phone,
      message,
      response,
    });
  } catch (error: any) {
    console.error("Test chat error:", error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

// Clear conversation context
router.post("/clear-context", async (req: Request, res: Response) => {
  const { phone } = req.body;

  if (!phone) {
    return res.status(400).json({ error: "phone required" });
  }

  clearContext(phone);
  res.json({ success: true, message: `Context cleared for ${phone}` });
});

// Batch test - test multiple messages in sequence
router.post("/conversation", async (req: Request, res: Response) => {
  const { phone, messages } = req.body;

  if (!phone || !messages || !Array.isArray(messages)) {
    return res.status(400).json({
      error: "phone and messages[] required",
      example: {
        phone: "919876543210",
        messages: ["hi", "500 ka grocery liya", "show expenses"],
      },
    });
  }

  try {
    const results = [];

    for (const message of messages) {
      const response = await handleMessage(phone, message);
      results.push({ user: message, assistant: response });

      // Small delay between messages
      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    res.json({ success: true, phone, conversation: results });
  } catch (error: any) {
    console.error("Conversation test error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
