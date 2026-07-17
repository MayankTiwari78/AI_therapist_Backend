import mongoose, { Document, Schema, Types } from "mongoose";

export const MEMORY_TYPES = [
  "personal_context",
  "goal",
  "preference",
  "project",
  "education",
  "work",
  "relationship",
  "skill",
  "hobby",
  "health",
  "custom",
  "stress_trigger",
  "coping_strategy",
  "important_event",
  "language_preference",
] as const;

export const MEMORY_STATUSES = ["active", "archived"] as const;

export type KnownMemoryType = (typeof MEMORY_TYPES)[number];
export type MemoryType = KnownMemoryType | (string & {});
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export interface IMemory extends Document {
  userId: Types.ObjectId;
  type: MemoryType;
  title: string;
  content: string;
  learnedAssociations?: {
    phrase: string;
    normalizedPhrase: string;
    weight: number;
    count: number;
  }[];
  sourceSessionId?: string;
  confidenceScore: number;
  importanceScore: number;
  status: MemoryStatus;
  lastUsedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const memorySchema = new Schema<IMemory>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    type: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 1000,
    },
    learnedAssociations: [
      {
        phrase: {
          type: String,
          trim: true,
          maxlength: 120,
        },
        normalizedPhrase: {
          type: String,
          trim: true,
          maxlength: 120,
          index: true,
        },
        weight: {
          type: Number,
          min: 0,
          max: 1,
          default: 0.6,
        },
        count: {
          type: Number,
          min: 1,
          default: 1,
        },
      },
    ],
    sourceSessionId: {
      type: String,
      trim: true,
      maxlength: 120,
      index: true,
    },
    confidenceScore: {
      type: Number,
      min: 0,
      max: 1,
      default: 0.8,
    },
    importanceScore: {
      type: Number,
      min: 0,
      max: 1,
      default: 0.5,
    },
    status: {
      type: String,
      enum: MEMORY_STATUSES,
      default: "active",
      index: true,
    },
    lastUsedAt: Date,
  },
  {
    timestamps: true,
  }
);

memorySchema.index({ userId: 1, status: 1, type: 1 });
memorySchema.index({ userId: 1, status: 1, importanceScore: -1, updatedAt: -1 });
memorySchema.index({ userId: 1, sourceSessionId: 1 });

export const Memory = mongoose.model<IMemory>("Memory", memorySchema);
