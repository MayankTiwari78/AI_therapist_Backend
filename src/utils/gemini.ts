import {
  ApiError,
  GoogleGenAI,
  type GenerateContentConfig,
  type Model,
} from "@google/genai";
import { MessageAnalysis } from "../types/inngest";
import { logger } from "./logger";

export const DEFAULT_THERAPEUTIC_RESPONSE =
  "I'm here to support you. Could you tell me more about what's on your mind?";

const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16000];
const TEMPORARY_FAILURE_STATUSES = new Set([429, 500, 502, 503, 504]);
const MODEL_UNAVAILABLE_STATUSES = new Set([400, 403, 404]);

let genAI: GoogleGenAI | null = null;
let modelCache: { expiresAt: number; models: string[] } | null = null;
let modelListPromise: Promise<string[]> | null = null;

export class GeminiApiError extends Error {
  status?: number;
  model?: string;

  constructor(
    message: string,
    options: {
      status?: number;
      model?: string;
    } = {}
  ) {
    super(message);
    this.name = "GeminiApiError";
    this.status = options.status;
    this.model = options.model;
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

const getErrorStatus = (error: unknown) => {
  if (error instanceof ApiError || error instanceof GeminiApiError) {
    return error.status;
  }

  const status = (error as { status?: unknown })?.status;
  if (typeof status === "number") {
    return status;
  }

  const message = getErrorMessage(error);
  const jsonStart = message.indexOf("{");

  if (jsonStart === -1) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(message.slice(jsonStart)) as {
      error?: { code?: number };
    };
    return parsed.error?.code;
  } catch {
    return undefined;
  }
};

const normalizeModelName = (name?: string) =>
  name?.trim().replace(/^models\//, "");

const getSupportedActions = (model: Model) => {
  const legacyMethods =
    (model as { supportedGenerationMethods?: string[] })
      .supportedGenerationMethods || [];

  return [...(model.supportedActions || []), ...legacyMethods].map((action) =>
    action.toLowerCase()
  );
};

const supportsGenerateContent = (model: Model) => {
  const actions = getSupportedActions(model);

  if (actions.length === 0) {
    return true;
  }

  return actions.some(
    (action) =>
      action.includes("generatecontent") ||
      action.includes("generate_content")
  );
};

const isTextGenerationModel = (modelName: string) => {
  const name = modelName.toLowerCase();

  if (!name.includes("gemini")) {
    return false;
  }

  return ![
    "embedding",
    "imagen",
    "image",
    "banana",
    "veo",
    "lyria",
    "live",
    "tts",
    "robot",
    "omni",
    "translate",
  ].some((excluded) => name.includes(excluded));
};

const getVersionScore = (modelName: string) => {
  const versionMatch = modelName.match(/gemini-(\d+(?:\.\d+)?)/);

  if (!versionMatch) {
    return 0;
  }

  return Number(versionMatch[1]) * 1000;
};

const getModelScore = (modelName: string) => {
  const name = modelName.toLowerCase();
  let score = getVersionScore(name);

  if (name.includes("flash") && !name.includes("lite")) {
    score += 500;
  } else if (name.includes("flash-lite") || name.includes("lite")) {
    score += 400;
  } else if (name.includes("pro")) {
    score += 300;
  }

  if (!name.includes("preview") && !name.includes("experimental")) {
    score += 100;
  } else if (name.includes("preview")) {
    score += 25;
  }

  return score;
};

const unique = <T>(items: T[]) => Array.from(new Set(items));

const listAvailableGeminiModels = async () => {
  const pager = await getGeminiClient().models.list({
    config: { pageSize: 100, queryBase: true },
  });
  const models: string[] = [];

  for await (const model of pager) {
    const modelName = normalizeModelName(model.name);

    if (
      modelName &&
      supportsGenerateContent(model) &&
      isTextGenerationModel(modelName)
    ) {
      models.push(modelName);
    }
  }

  return unique(models).sort((a, b) => getModelScore(b) - getModelScore(a));
};

export const getAvailableGeminiModels = async (refresh = false) => {
  if (!refresh && modelCache && modelCache.expiresAt > Date.now()) {
    return modelCache.models;
  }

  if (!refresh && modelListPromise) {
    return modelListPromise;
  }

  modelListPromise = listAvailableGeminiModels()
    .then((models) => {
      if (models.length === 0) {
        throw new GeminiApiError(
          "No Gemini text generation models are available for this API key"
        );
      }

      modelCache = {
        expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
        models,
      };

      return models;
    })
    .catch((error) => {
      throw new GeminiApiError(
        `Unable to list available Gemini models: ${getErrorMessage(error)}`,
        { status: getErrorStatus(error) }
      );
    })
    .finally(() => {
      modelListPromise = null;
    });

  return modelListPromise;
};

const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const toGeminiApiError = (error: unknown, model?: string) =>
  new GeminiApiError(getErrorMessage(error), {
    status: getErrorStatus(error),
    model,
  });

export const generateGeminiText = async (
  contents: string,
  config?: GenerateContentConfig
) => {
  let models = await getAvailableGeminiModels();
  let lastError: GeminiApiError | null = null;
  const skippedModels = new Set<string>();

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) {
      await wait(RETRY_DELAYS_MS[attempt - 1]);
      models = await getAvailableGeminiModels(attempt === 1);
    }

    const candidates = models.filter((model) => !skippedModels.has(model));

    for (const model of candidates) {
      try {
        const response = await getGeminiClient().models.generateContent({
          model,
          contents,
          ...(config ? { config } : {}),
        });

        return response.text?.trim() || "";
      } catch (error) {
        const geminiError = toGeminiApiError(error, model);
        const status = geminiError.status;
        lastError = geminiError;

        if (status && TEMPORARY_FAILURE_STATUSES.has(status)) {
          logger.warn("Gemini model temporarily unavailable; trying fallback", {
            model,
            status,
            attempt: attempt + 1,
          });
          continue;
        }

        if (status && MODEL_UNAVAILABLE_STATUSES.has(status)) {
          logger.warn("Gemini model is unavailable for this key; skipping", {
            model,
            status,
          });
          skippedModels.add(model);
          continue;
        }

        throw geminiError;
      }
    }

    if (skippedModels.size >= models.length && lastError) {
      break;
    }
  }

  throw new GeminiApiError(
    lastError
      ? `All available Gemini models failed after retries. Last error: ${lastError.message}`
      : "No available Gemini model could generate a response",
    {
      status: lastError?.status || 503,
      model: lastError?.model,
    }
  );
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
  message:
    "The AI service is temporarily busy. Please try again in a moment.",
  details: getErrorMessage(error),
  model: error instanceof GeminiApiError ? error.model : undefined,
  retryable: true,
});

export const getGeminiErrorStatus = (error: unknown) =>
  error instanceof GeminiApiError && error.status
    ? error.status
    : getErrorStatus(error);
