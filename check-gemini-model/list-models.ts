import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY!,
});

async function run() {
  try {
    const models = await ai.models.list();

    console.log(models);
  } catch (e) {
    console.error(e);
  }
}

run();