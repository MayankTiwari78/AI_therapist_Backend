import mongoose from "mongoose";
import { getMongoConfig } from "../config/mongo";
import { logger } from "./logger";

export const connectDB = async () => {
  try {
    if (mongoose.connection.readyState === 1) {
      logger.info("MongoDB connection already established");
      return;
    }

    const mongoConfig = getMongoConfig();

    logger.info(`Environment: ${process.env.NODE_ENV}`);
    logger.info(`MongoDB mode: ${mongoConfig.mode}`);
    logger.info(`MongoDB host: ${mongoConfig.host}`);
    logger.info(`MongoDB variable: ${mongoConfig.variableName}`);
    logger.info(
      `Development DNS override: ${
        mongoConfig.dnsOverrideEnabled ? "enabled" : "disabled"
      }`
    );
    logger.info("Connecting to MongoDB...");

    await mongoose.connect(mongoConfig.uri);

    logger.info("Connected to MongoDB");
  } catch (error) {
    logger.error("MongoDB connection error:", error);
    throw error;
  }
};
