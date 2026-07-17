import { Request, Response } from "express";
import {
  archiveMemory,
  clearAllUserMemories,
  deleteMemory,
  getUserMemories,
  restoreMemory,
  setMemoryEnabled,
  updateMemory,
} from "../services/memoryService";

const getAuthenticatedUserId = (req: Request) => req.user?._id || req.user?.id;

const toSafeMemory = (memory: any) => ({
  _id: memory._id,
  type: memory.type,
  title: memory.title,
  content: memory.content,
  sourceSessionId: memory.sourceSessionId,
  confidenceScore: memory.confidenceScore,
  importanceScore: memory.importanceScore,
  status: memory.status,
  lastUsedAt: memory.lastUsedAt,
  createdAt: memory.createdAt,
  updatedAt: memory.updatedAt,
});

export const listMemories = async (req: Request, res: Response) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "User not authenticated" });
    }

    const includeArchived = req.query.includeArchived === "true";
    const memories = await getUserMemories(userId, includeArchived);

    res.json({
      success: true,
      memoryEnabled: req.user?.memoryEnabled === true,
      memories: memories.map(toSafeMemory),
    });
  } catch {
    res.status(500).json({ message: "Unable to fetch memories" });
  }
};

export const patchMemory = async (req: Request, res: Response) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "User not authenticated" });
    }

    const memory = await updateMemory(userId, req.params.id, req.body);

    if (!memory) {
      return res.status(404).json({ message: "Memory not found" });
    }

    res.json({ success: true, memory: toSafeMemory(memory) });
  } catch (error) {
    res.status(400).json({
      message:
        error instanceof Error ? error.message : "Unable to update memory",
    });
  }
};

export const removeMemory = async (req: Request, res: Response) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "User not authenticated" });
    }

    const memory = await deleteMemory(userId, req.params.id);

    if (!memory) {
      return res.status(404).json({ message: "Memory not found" });
    }

    res.json({ success: true, message: "Memory deleted" });
  } catch {
    res.status(500).json({ message: "Unable to delete memory" });
  }
};

export const clearMemories = async (req: Request, res: Response) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "User not authenticated" });
    }

    const result = await clearAllUserMemories(userId);
    res.json({
      success: true,
      deletedCount: result.deletedCount || 0,
      message: "Memories cleared",
    });
  } catch {
    res.status(500).json({ message: "Unable to clear memories" });
  }
};

export const patchMemorySettings = async (req: Request, res: Response) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "User not authenticated" });
    }

    if (typeof req.body.memoryEnabled !== "boolean") {
      return res
        .status(400)
        .json({ message: "memoryEnabled must be a boolean" });
    }

    const user = await setMemoryEnabled(userId, req.body.memoryEnabled);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json({
      success: true,
      memoryEnabled: user.memoryEnabled === true,
    });
  } catch {
    res.status(500).json({ message: "Unable to update memory settings" });
  }
};

export const archiveUserMemory = async (req: Request, res: Response) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "User not authenticated" });
    }

    const memory = await archiveMemory(userId, req.params.id);

    if (!memory) {
      return res.status(404).json({ message: "Memory not found" });
    }

    res.json({ success: true, memory: toSafeMemory(memory) });
  } catch {
    res.status(500).json({ message: "Unable to archive memory" });
  }
};

export const restoreUserMemory = async (req: Request, res: Response) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "User not authenticated" });
    }

    const memory = await restoreMemory(userId, req.params.id);

    if (!memory) {
      return res.status(404).json({ message: "Memory not found" });
    }

    res.json({ success: true, memory: toSafeMemory(memory) });
  } catch {
    res.status(500).json({ message: "Unable to restore memory" });
  }
};
