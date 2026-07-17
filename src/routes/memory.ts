import express from "express";
import {
  archiveUserMemory,
  clearMemories,
  listMemories,
  patchMemory,
  patchMemorySettings,
  removeMemory,
  restoreUserMemory,
} from "../controllers/memoryController";
import { auth } from "../middleware/auth";

const router = express.Router();

router.use(auth);

router.get("/", listMemories);
router.delete("/", clearMemories);
router.patch("/settings", patchMemorySettings);
router.patch("/:id", patchMemory);
router.delete("/:id", removeMemory);
router.post("/:id/archive", archiveUserMemory);
router.post("/:id/restore", restoreUserMemory);

export default router;
