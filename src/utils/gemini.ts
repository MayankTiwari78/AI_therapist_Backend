import {
  ApiError,
  GoogleGenAI,
  type GenerateContentConfig,
} from "@google/genai";
import { MessageAnalysis } from "../types/inngest";

export const GEMINI_MODEL = "gemini-3.5-flash";
export const DEFAULT_THERAPEUTIC_RESPONSE =
  "I'm here to support you. Could you tell me more about what's on your mind?";

let genAI: GoogleGenAI | null = null;

export class GeminiApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiApiError";
  }
}

const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new GeminiApiError("GEMINI_API_KEY is not configured");
  }

  if (!genAI) {
    genAI = new GoogleGenAI({ apiKey });
  }

  return genAI;
};

export const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown error";
  }
};

export const generateGeminiText = async (
  contents: string,
  config?: GenerateContentConfig
) => {
  try {
    const response = await getGeminiClient().models.generateContent({
      model: GEMINI_MODEL,
      contents,
      ...(config ? { config } : {}),
    });

    return response.text?.trim() || "";
  } catch (error) {
    if (error instanceof GeminiApiError) {
      throw error;
    }

    if (error instanceof ApiError) {
      throw new GeminiApiError(error.message);
    }

    throw new GeminiApiError(getErrorMessage(error));
  }
};

const getJsonCandidates = (text: string) => {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const unfenced = fencedMatch?.[1]?.trim() || trimmed;
  const candidates = [unfenced];

  const objectStart = unfenced.indexOf("{");
  const objectEnd = unfenced.lastIndexOf("}");

  if (objectStart !== -1 && objectEnd > objectStart) {
    candidates.push(unfenced.slice(objectStart, objectEnd + 1));
  }

  const arrayStart = unfenced.indexOf("[");
  const arrayEnd = unfenced.lastIndexOf("]");

  if (arrayStart !== -1 && arrayEnd > arrayStart) {
    candidates.push(unfenced.slice(arrayStart, arrayEnd + 1));
  }

  return candidates;
};

export const parseGeminiJson = <T>(text: string, fallback: T): T => {
  for (const candidate of getJsonCandidates(text)) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      continue;
    }
  }

  return fallback;
};

export const createDefaultMessageAnalysis = (): MessageAnalysis => ({
  emotionalState: "neutral",
  themes: [],
  riskLevel: 0,
  recommendedApproach: "supportive",
  progressIndicators: [],
});

export const isGeminiApiError = (error: unknown): error is GeminiApiError =>
  error instanceof GeminiApiError;

export const toGeminiErrorPayload = (error: unknown) => ({
  success: false,
  message: "Gemini API Error",
  details: getErrorMessage(error),
});
