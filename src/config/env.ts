import fs from "fs";
import path from "path";
import dotenv from "dotenv";

const DEFAULT_NODE_ENV = "development";
const nodeEnv = (process.env.NODE_ENV || DEFAULT_NODE_ENV).trim();

process.env.NODE_ENV = nodeEnv;

const isProduction = nodeEnv === "production";
const envFiles = isProduction
  ? []
  : [".env.local", `.env.${nodeEnv}`, ".env"];

const loadedEnvFiles: string[] = [];

for (const fileName of envFiles) {
  const filePath = path.resolve(process.cwd(), fileName);

  if (!fs.existsSync(filePath)) {
    continue;
  }

  const result = dotenv.config({
    path: filePath,
    override: false,
  });

  if (result.error) {
    throw result.error;
  }

  loadedEnvFiles.push(fileName);
}

export const env = {
  isProduction,
  loadedEnvFiles,
  nodeEnv,
};
