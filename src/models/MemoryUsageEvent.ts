import mongoose, { Document, Schema, Types } from "mongoose";

export interface IMemoryUsageEvent extends Document {
  userId: Types.ObjectId;
  sessionId?: string;
  message: string;
  intent: string;
  mode: string;
  intentConfidence: number;
  selectedMemories: {
    memoryId: Types.ObjectId;
    type?: string;
    title?: string;
    score: number;
    reasons: string[];
  }[];
  retrievalSummary?: Record<string, unknown>;
  createdAt: Date;
}

const memoryUsageEventSchema = new Schema<IMemoryUsageEvent>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    sessionId: {
      type: String,
      trim: true,
      maxlength: 120,
      index: true,
    },
    message: {
      type: String,
      required: true,
      maxlength: 1000,
    },
    intent: {
      type: String,
      required: true,
      index: true,
    },
    mode: {
      type: String,
      required: true,
      index: true,
    },
    intentConfidence: {
      type: Number,
      min: 0,
      max: 1,
      default: 0,
    },
    selectedMemories: [
      {
        memoryId: {
          type: Schema.Types.ObjectId,
          ref: "Memory",
          required: true,
        },
        type: String,
        title: String,
        score: {
          type: Number,
          min: 0,
          default: 0,
        },
        reasons: [String],
      },
    ],
    retrievalSummary: Schema.Types.Mixed,
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

memoryUsageEventSchema.index({ userId: 1, createdAt: -1 });

export const MemoryUsageEvent = mongoose.model<IMemoryUsageEvent>(
  "MemoryUsageEvent",
  memoryUsageEventSchema
);
