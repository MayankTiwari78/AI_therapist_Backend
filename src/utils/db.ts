import mongoose from "mongoose";
import { logger } from "./logger";

const MONGODB_URI = process.env.MONGODB_URI!;

export const connectDB = async () => {
  try {
    console.log("Connecting URI:", MONGODB_URI);

    await mongoose.connect(MONGODB_URI);

    logger.info("Connected to MongoDB Atlas");
  } catch (error) {
    logger.error("MongoDB connection error:", error);
    process.exit(1);
  }
};