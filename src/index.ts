import { env } from "./config/env";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";

import { serve } from "inngest/express";
import { errorHandler } from "./middleware/errorHandler";
import { logger } from "./utils/logger";
import authRouter from "./routes/auth";
import chatRouter from "./routes/chat";
import moodRouter from "./routes/mood";
import activityRouter from "./routes/activity";
import memoryRouter from "./routes/memory";
import { connectDB } from "./utils/db";
import { inngest } from "./inngest/client";
import { functions as inngestFunctions } from "./inngest/functions";

// Create Express app
const app = express();

// ======================
// Middleware
// ======================

app.use(helmet());

// CORS Configuration
app.use(
  cors({
    origin: [
      "http://localhost:3000",
      "https://ai-therapist-indol.vercel.app",
    ],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json());
app.use(morgan("dev"));

// ======================
// Inngest
// ======================

app.use(
  "/api/inngest",
  serve({
    client: inngest,
    functions: inngestFunctions,
  })
);

// ======================
// Routes
// ======================

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "AI Therapist Backend Running",
  });
});

app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: "ok",
    message: "Server is running",
  });
});

app.use("/auth", authRouter);
app.use("/chat", chatRouter);
app.use("/api/mood", moodRouter);
app.use("/api/activity", activityRouter);
app.use("/api/memories", memoryRouter);

// ======================
// Error Handler
// ======================

app.use(errorHandler);

// ======================
// Start Server
// ======================

const startServer = async () => {
  try {
    logger.info(`Environment: ${env.nodeEnv}`);
    logger.info(
      `Loaded env files: ${
        env.loadedEnvFiles.length > 0
          ? env.loadedEnvFiles.join(", ")
          : "none (process environment only)"
      }`
    );

    await connectDB();

    const PORT = process.env.PORT || 3001;

    app.listen(PORT, () => {
      logger.info(`Server is running on port ${PORT}`);
      logger.info(
        `Inngest endpoint available at http://localhost:${PORT}/api/inngest`
      );
    });
  } catch (error) {
    logger.error("Failed to start server:", error);
    process.exit(1);
  }
};

startServer();
