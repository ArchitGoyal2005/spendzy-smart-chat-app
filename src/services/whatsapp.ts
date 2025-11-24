import axios from "axios";

const WHATSAPP_TOKEN = process.env.WA_ACCESS_TOKEN;
const WHATSAPP_PHONE_ID = process.env.WA_PHONE_NUMBER_ID;

export async function sendWhatsAppMessage(
  to: string,
  message: string
): Promise<boolean> {
  // Mock mode if WhatsApp not configured
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID) {
    console.log(`📤 [Mock] To ${to}: ${message}`);
    return true;
  }

  try {
    await axios.post(
      `https://graph.facebook.com/v18.0/${WHATSAPP_PHONE_ID}/messages`,
      {
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: message },
      },
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          "Content-Type": "application/json",
        },
      }
    );

    console.log(`✅ Message sent to ${to}`);
    return true;
  } catch (error: any) {
    console.error(
      "WhatsApp send error:",
      error.response?.data || error.message
    );
    return false;
  }
}

export async function sendWhatsAppTemplate(
  to: string,
  templateName: string,
  languageCode: string = "en"
): Promise<boolean> {
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID) {
    console.log(`📤 [Mock Template] To ${to}: ${templateName}`);
    return true;
  }

  try {
    await axios.post(
      `https://graph.facebook.com/v18.0/${WHATSAPP_PHONE_ID}/messages`,
      {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: templateName,
          language: { code: languageCode },
        },
      },
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          "Content-Type": "application/json",
        },
      }
    );

    console.log(`✅ Template sent to ${to}`);
    return true;
  } catch (error: any) {
    console.error(
      "WhatsApp template error:",
      error.response?.data || error.message
    );
    return false;
  }
}
