import express from "express";
import dotenv from "dotenv";
import routes from "./routes";

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// Health check
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "spendzy",
    timestamp: new Date().toISOString(),
  });
});

// API Routes
app.use("/", routes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Error handler
app.use(
  (
    err: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    console.error("Server error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
);

// Start server
app.listen(PORT, () => {
  const whatsappConfigured = !!(
    process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID
  );

  console.log(`
╔═══════════════════════════════════════════╗
║         🚀 SPENDZY SERVER RUNNING         ║
╠═══════════════════════════════════════════╣
║  Port:     ${PORT}                            ║
║  Health:   http://localhost:${PORT}/health    ║
║  Webhook:  http://localhost:${PORT}/webhook   ║
╠═══════════════════════════════════════════╣
║  TEST ENDPOINTS:                          ║
║  POST /test/chat         - Single message ║
║  POST /test/conversation - Multi message  ║
║  POST /test/clear-context - Clear context ║
╠═══════════════════════════════════════════╣
║  WhatsApp: ${
    whatsappConfigured ? "✅ Configured" : "⚠️  Mock Mode"
  }           ║
╚═══════════════════════════════════════════╝
  `);
});

export default app;
