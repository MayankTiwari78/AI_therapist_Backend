import express from "express";
import {
  createChatSession,
  getChatSession,
  sendMessage,
  getChatHistory,
} from "../controllers/chat";
import { auth } from "../middleware/auth";

const router = express.Router();

router.use(auth);

// GET ALL SESSIONS
router.get("/sessions", async (req, res) => {
  try {
    res.json([]);
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch chat sessions",
    });
  }
});

// CREATE SESSION
router.post("/sessions", createChatSession);

// GET SINGLE SESSION
router.get("/sessions/:sessionId", getChatSession);

// SEND MESSAGE
router.post("/sessions/:sessionId/messages", sendMessage);

// GET HISTORY
router.get("/sessions/:sessionId/history", getChatHistory);

export default router;