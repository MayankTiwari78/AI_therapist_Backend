import { Types } from "mongoose";
import { MemoryUsageEvent } from "../models/MemoryUsageEvent";
import { logger } from "../utils/logger";

export interface MemoryUsageSelection {
  memoryId: Types.ObjectId;
  type?: string;
  title?: string;
  score: number;
  reasons: string[];
}

export interface MemoryUsagePayload {
  userId: string | Types.ObjectId;
  sessionId?: string;
  message: string;
  intent: string;
  mode: string;
  intentConfidence: number;
  selectedMemories: MemoryUsageSelection[];
  retrievalSummary?: Record<string, unknown>;
}

export const recordMemoryUsageFeedback = async ({
  userId,
  sessionId,
  message,
  intent,
  mode,
  intentConfidence,
  selectedMemories,
  retrievalSummary,
}: MemoryUsagePayload) => {
  try {
    await MemoryUsageEvent.create({
      userId,
      sessionId,
      message: message.slice(0, 1000),
      intent,
      mode,
      intentConfidence,
      selectedMemories,
      retrievalSummary,
    });
  } catch (error) {
    logger.warn("Unable to store memory usage feedback", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};
