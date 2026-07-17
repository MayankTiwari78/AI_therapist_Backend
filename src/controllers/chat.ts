import { Request, Response } from "express";
import { ChatSession, IChatSession } from "../models/ChatSession";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../utils/logger";
import { inngest } from "../inngest/client";
import { User } from "../models/User";
import { InngestSessionResponse, InngestEvent } from "../types/inngest";
import { Types } from "mongoose";
import {
  DEFAULT_THERAPEUTIC_RESPONSE,
  createDefaultMessageAnalysis,
  getGeminiErrorStatus,
  generateGeminiText,
  isGeminiApiError,
  parseGeminiJson,
  toGeminiErrorPayload,
} from "../utils/gemini";
import {
  extractMemoriesFromConversation,
  formatConversationContextBlock,
  formatMemoryContextBlock,
  getRelevantMemoriesWithDebug,
  getUserMemories,
  saveOrUpdateMemories,
} from "../services/memoryService";
import { recordMemoryUsageFeedback } from "../services/memoryUsageService";
import {
  buildMemoryRecallResponse,
  buildStrategicResponsePrompt,
  classifyConversationIntent,
} from "../services/responseStrategyService";

// Create a new chat session
export const createChatSession = async (req: Request, res: Response) => {
  try {
    // Check if user is authenticated
    if (!req.user || !req.user.id) {
      return res
        .status(401)
        .json({ message: "Unauthorized - User not authenticated" });
    }

    const userId = new Types.ObjectId(req.user.id);
    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Generate a unique sessionId
    const sessionId = uuidv4();

    const session = new ChatSession({
      sessionId,
      userId,
      startTime: new Date(),
      status: "active",
      messages: [],
    });

    await session.save();

    res.status(201).json({
      message: "Chat session created successfully",
      sessionId: session.sessionId,
    });
  } catch (error) {
    logger.error("Error creating chat session:", error);
    res.status(500).json({
      message: "Error creating chat session",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

// Send a message in the chat session
export const sendMessage = async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { message } = req.body;
    const userId = new Types.ObjectId(req.user.id);

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ message: "Message is required" });
    }

    const userMessage = message.trim().slice(0, 4000);

    logger.info("Processing chat message", {
      sessionId,
      userId: userId.toString(),
    });

    // Find session by sessionId
    const session = await ChatSession.findOne({ sessionId });
    if (!session) {
      logger.warn("Session not found:", { sessionId });
      return res.status(404).json({ message: "Session not found" });
    }

    if (session.userId.toString() !== userId.toString()) {
      logger.warn("Unauthorized access attempt:", { sessionId, userId });
      return res.status(403).json({ message: "Unauthorized" });
    }

    const recentMessages = session.messages.map((message) => ({
      role: message.role,
      content: message.content,
    }));
    const memoryRetrieval = await getRelevantMemoriesWithDebug(userId, userMessage, 8, {
      recentMessages,
    });
    const relevantMemories = memoryRetrieval.memories;
    const memoryContext = formatMemoryContextBlock(relevantMemories);
    const conversationContext = formatConversationContextBlock(recentMessages);
    const responseStrategy = classifyConversationIntent({
      message: userMessage,
      recentMessages,
      relevantMemories,
      memoryEvidence: {
        topScore: memoryRetrieval.debug.topScore,
        selectedCount: memoryRetrieval.debug.selectedMemories.length,
        reasons: memoryRetrieval.debug.selectedMemories.flatMap(
          (memory) => memory.reasons
        ),
      },
    });
    const showTherapyMetadata = responseStrategy.mode === "therapist";

    // Create Inngest event for message processing
    const event: InngestEvent = {
      name: "therapy/session.message",
      data: {
        message: userMessage,
        history: session.messages,
        memory: {
          userProfile: {
            emotionalState: [],
            riskLevel: 0,
            preferences: {},
          },
          sessionContext: {
            conversationThemes: [],
            currentTechnique: null,
          },
        },
        goals: [],
        systemPrompt: `You are an AI therapist assistant. Your role is to:
        1. Provide empathetic and supportive responses
        2. Use evidence-based therapeutic techniques
        3. Maintain professional boundaries
        4. Monitor for risk factors
        5. Guide users toward their therapeutic goals`,
      },
    };

    // Send event to Inngest for logging and analytics
    await inngest.send(event);

    if (responseStrategy.mode === "memory_assistant") {
      const memoriesForRecall =
        relevantMemories.length > 0
          ? relevantMemories
          : await getUserMemories(userId, false);
      const response = buildMemoryRecallResponse({
        message: userMessage,
        memories: memoriesForRecall,
        recentMessages,
      });
      const analysis = {
        ...createDefaultMessageAnalysis(),
        themes: [responseStrategy.intent],
        recommendedApproach: "memory_assistant",
      };

      session.messages.push({
        role: "user",
        content: userMessage,
        timestamp: new Date(),
      });

      session.messages.push({
        role: "assistant",
        content: response,
        timestamp: new Date(),
        metadata: {
          analysis,
          responseStrategy,
          showTherapyMetadata: false,
          progress: {
            emotionalState: analysis.emotionalState,
            riskLevel: analysis.riskLevel,
          },
        },
      });

      await session.save();
      void recordMemoryUsageFeedback({
        userId,
        sessionId,
        message: userMessage,
        intent: responseStrategy.intent,
        mode: responseStrategy.mode,
        intentConfidence: responseStrategy.confidence,
        selectedMemories: memoryRetrieval.debug.selectedMemories,
        retrievalSummary: {
          topScore: memoryRetrieval.debug.topScore,
          elapsedMs: memoryRetrieval.debug.elapsedMs,
          signals: memoryRetrieval.debug.signals,
          strategySignals: responseStrategy.signals,
        },
      });
      logger.info("Generated memory recall response", {
        sessionId,
        intent: responseStrategy.intent,
      });

      return res.json({
        response,
        message: response,
        analysis,
        metadata: {
          responseStrategy,
          showTherapyMetadata: false,
          progress: {
            emotionalState: analysis.emotionalState,
            riskLevel: analysis.riskLevel,
          },
        },
      });
    }

    // Analyze the message
    const analysisPrompt = `Analyze this therapy message and provide insights. Return ONLY a valid JSON object with no markdown formatting or additional text.
    Message: ${userMessage}
    ${memoryContext ? `Relevant long-term context:\n${memoryContext}` : ""}
    ${conversationContext ? `${conversationContext}` : ""}
    Context: ${JSON.stringify({
      memory: event.data.memory,
      goals: event.data.goals,
    })}
    
    Required JSON structure:
    {
      "emotionalState": "string",
      "themes": ["string"],
      "riskLevel": number,
      "recommendedApproach": "string",
      "progressIndicators": ["string"]
    }`;

    const analysisText = await generateGeminiText(analysisPrompt, {
      responseMimeType: "application/json",
    });
    const analysis = parseGeminiJson(
      analysisText,
      createDefaultMessageAnalysis()
    );

    logger.info("Message analysis completed", { sessionId });

    // Generate response using the detected conversation strategy
    const responsePrompt = buildStrategicResponsePrompt({
      systemPrompt: event.data.systemPrompt || "",
      message: userMessage,
      intent: responseStrategy.intent,
      analysis,
      memoryContext,
      conversationContext,
      goals: event.data.goals,
    });

    const response =
      (await generateGeminiText(responsePrompt)) || DEFAULT_THERAPEUTIC_RESPONSE;

    logger.info("Generated chat response", { sessionId });

    // Add message to session history
    session.messages.push({
      role: "user",
      content: userMessage,
      timestamp: new Date(),
    });

    session.messages.push({
      role: "assistant",
      content: response,
      timestamp: new Date(),
      metadata: {
        analysis,
        responseStrategy,
        showTherapyMetadata,
        progress: {
          emotionalState: analysis.emotionalState,
          riskLevel: analysis.riskLevel,
        },
      },
    });

    // Save the updated session
    await session.save();
    void recordMemoryUsageFeedback({
      userId,
      sessionId,
      message: userMessage,
      intent: responseStrategy.intent,
      mode: responseStrategy.mode,
      intentConfidence: responseStrategy.confidence,
      selectedMemories: memoryRetrieval.debug.selectedMemories,
      retrievalSummary: {
        topScore: memoryRetrieval.debug.topScore,
        elapsedMs: memoryRetrieval.debug.elapsedMs,
        signals: memoryRetrieval.debug.signals,
        strategySignals: responseStrategy.signals,
      },
    });
    logger.info("Session updated successfully:", { sessionId });

    setImmediate(() => {
      void extractMemoriesFromConversation({
        userId,
        userMessage,
        assistantMessage: response,
        sourceSessionId: session.sessionId,
      })
        .then((memories) =>
          saveOrUpdateMemories({
            userId,
            memories,
            sourceSessionId: session.sessionId,
          })
        )
        .catch((memoryError) => {
          logger.warn("Memory save failed after chat response", {
            error:
              memoryError instanceof Error
                ? memoryError.message
                : "Unknown error",
          });
        });
    });

    // Return the response
    res.json({
      response,
      message: response,
      analysis,
      metadata: {
        responseStrategy,
        showTherapyMetadata,
        progress: {
          emotionalState: analysis.emotionalState,
          riskLevel: analysis.riskLevel,
        },
      },
    });
  } catch (error) {
    logger.error("Error in sendMessage:", error);

    if (isGeminiApiError(error)) {
      const statusCode = getGeminiErrorStatus(error);

      return res
        .status(statusCode && statusCode < 500 ? 503 : statusCode || 503)
        .json(toGeminiErrorPayload(error));
    }

    res.status(500).json({
      success: false,
      message: "Error processing message",
    });
  }
};

// Get chat session history
export const getSessionHistory = async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const userId = new Types.ObjectId(req.user.id);

    const session = (await ChatSession.findById(
      sessionId
    ).exec()) as IChatSession;
    if (!session) {
      return res.status(404).json({ message: "Session not found" });
    }

    if (session.userId.toString() !== userId.toString()) {
      return res.status(403).json({ message: "Unauthorized" });
    }

    res.json({
      messages: session.messages,
      startTime: session.startTime,
      status: session.status,
    });
  } catch (error) {
    logger.error("Error fetching session history:", error);
    res.status(500).json({ message: "Error fetching session history" });
  }
};

export const getChatSession = async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    logger.info(`Getting chat session: ${sessionId}`);
    const chatSession = await ChatSession.findOne({ sessionId });
    if (!chatSession) {
      logger.warn(`Chat session not found: ${sessionId}`);
      return res.status(404).json({ error: "Chat session not found" });
    }
    logger.info(`Found chat session: ${sessionId}`);
    res.json(chatSession);
  } catch (error) {
    logger.error("Failed to get chat session:", error);
    res.status(500).json({ error: "Failed to get chat session" });
  }
};

export const getChatHistory = async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const userId = new Types.ObjectId(req.user.id);

    // Find session by sessionId instead of _id
    const session = await ChatSession.findOne({ sessionId });
    if (!session) {
      return res.status(404).json({ message: "Session not found" });
    }

    if (session.userId.toString() !== userId.toString()) {
      return res.status(403).json({ message: "Unauthorized" });
    }

    res.json(session.messages);
  } catch (error) {
    logger.error("Error fetching chat history:", error);
    res.status(500).json({ message: "Error fetching chat history" });
  }
};
