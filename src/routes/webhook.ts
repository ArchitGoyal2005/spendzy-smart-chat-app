import { Router, Request, Response } from "express";
import { handleMessage } from "../services/chatHandler";
import { sendWhatsAppMessage } from "../services/whatsapp";
import { WhatsAppWebhookBody } from "../types";

const router = Router();

const VERIFY_TOKEN = process.env.WA_VERIFY_TOKEN || "spendzy_verify_token";

// WhatsApp webhook verification (GET)
router.get("/", (req: Request, res: Response) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("✅ Webhook verified");
    res.status(200).send(challenge);
  } else {
    console.log("❌ Webhook verification failed");
    res.sendStatus(403);
  }
});

// WhatsApp webhook - receive messages (POST)
router.post("/", async (req: Request, res: Response) => {
  try {
    const body: WhatsAppWebhookBody = req.body;

    if (body.object !== "whatsapp_business_account") {
      return res.sendStatus(404);
    }

    // Process each entry
    for (const entry of body.entry) {
      for (const change of entry.changes) {
        const messages = change.value.messages;

        if (!messages) continue;

        for (const message of messages) {
          // Only handle text messages
          if (message.type !== "text" || !message.text?.body) continue;

          const phone = message.from;
          const text = message.text.body;

          console.log(`\n📱 Incoming: ${phone}: ${text}`);

          // Process message and get response
          const response = await handleMessage(phone, text);

          // Send response back to WhatsApp
          await sendWhatsAppMessage(phone, response);
        }
      }
    }

    res.sendStatus(200);
  } catch (error) {
    console.error("Webhook error:", error);
    res.sendStatus(500);
  }
});

export default router;
