export type FeatureVector = Map<string, number>;

export interface SemanticMatch {
  score: number;
  semanticScore: number;
  entityScore: number;
  lexicalScore: number;
  sharedEntities: string[];
  sharedTerms: string[];
}

export interface ScoredCandidate<T> extends SemanticMatch {
  item: T;
}

const VECTOR_CACHE_LIMIT = 1200;
const vectorCache = new Map<string, FeatureVector>();

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "do",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "how",
  "i",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "or",
  "our",
  "please",
  "that",
  "the",
  "this",
  "to",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "who",
  "why",
  "with",
  "you",
  "your",
]);

const DOMAIN_STOP_WORDS = new Set([
  "about",
  "again",
  "anything",
  "continue",
  "know",
  "last",
  "remember",
  "same",
  "tell",
  "thing",
  "topic",
]);

const normalizeWhitespace = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

export const normalizeSemanticText = (value: unknown) => {
  if (typeof value !== "string") {
    return "";
  }

  return normalizeWhitespace(value)
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9+#.\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
};

const normalizeToken = (token: string) => {
  let cleaned = token
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");

  if (!cleaned) {
    return "";
  }

  if (cleaned.length > 5 && cleaned.endsWith("ies")) {
    cleaned = `${cleaned.slice(0, -3)}y`;
  } else if (cleaned.length > 5 && cleaned.endsWith("ing")) {
    cleaned = cleaned.slice(0, -3);
  } else if (cleaned.length > 4 && cleaned.endsWith("ed")) {
    cleaned = cleaned.slice(0, -2);
  } else if (cleaned.length > 4 && cleaned.endsWith("s")) {
    cleaned = cleaned.slice(0, -1);
  }

  return cleaned;
};

export const tokenizeSemanticText = (
  value: string,
  { includeStopWords = false } = {}
) =>
  normalizeSemanticText(value)
    .split(/\s+/)
    .map(normalizeToken)
    .filter(
      (token) =>
        token &&
        (includeStopWords || (!STOP_WORDS.has(token) && token.length > 1))
    );

const addFeature = (features: FeatureVector, key: string, weight: number) => {
  features.set(key, (features.get(key) || 0) + weight);
};

export const extractSemanticEntities = (value: string) => {
  const entities = new Set<string>();
  const source = normalizeWhitespace(value);
  const properNounPattern =
    /\b(?:[A-Z][A-Za-z0-9+#.]*|[A-Z]{2,})(?:\s+(?:[A-Z][A-Za-z0-9+#.]*|[A-Z]{2,}))*\b/g;
  const degreePattern =
    /\b(?:[A-Z]\.?){1,4}(?:Tech|Sc|Com|A|E|BA|CA|CS)?\.?\b/g;
  const quotedPattern = /["'`](.{2,80}?)["'`]/g;

  for (const match of source.matchAll(properNounPattern)) {
    const normalized = normalizeSemanticText(match[0]);
    if (normalized.length > 1 && !STOP_WORDS.has(normalized)) {
      entities.add(normalized);
    }
  }

  for (const match of source.matchAll(degreePattern)) {
    const normalized = normalizeSemanticText(match[0]);
    if (normalized.length > 1) {
      entities.add(normalized);
    }
  }

  for (const match of source.matchAll(quotedPattern)) {
    const normalized = normalizeSemanticText(match[1]);
    if (normalized.length > 1) {
      entities.add(normalized);
    }
  }

  tokenizeSemanticText(value).forEach((token) => {
    if (
      token.length >= 4 &&
      !DOMAIN_STOP_WORDS.has(token) &&
      /[a-z]/.test(token)
    ) {
      entities.add(token);
    }
  });

  return [...entities];
};

const buildVector = (value: string): FeatureVector => {
  const features: FeatureVector = new Map();
  const normalized = normalizeSemanticText(value);
  const tokens = tokenizeSemanticText(normalized);
  const entities = extractSemanticEntities(value);

  tokens.forEach((token, index) => {
    addFeature(features, `token:${token}`, 0.82);

    if (index < tokens.length - 1) {
      addFeature(features, `phrase:${token}_${tokens[index + 1]}`, 0.42);
    }

    if (token.length >= 4) {
      for (let index = 0; index <= token.length - 3; index += 1) {
        addFeature(features, `gram:${token.slice(index, index + 3)}`, 0.045);
      }
    }
  });

  entities.forEach((entity) => {
    addFeature(features, `entity:${entity}`, 1.45);
  });

  return features;
};

export const buildSemanticFeatures = (value: string): FeatureVector => {
  const cacheKey = normalizeSemanticText(value).slice(0, 2000);
  const cached = vectorCache.get(cacheKey);

  if (cached) {
    return cached;
  }

  const features = buildVector(value);
  vectorCache.set(cacheKey, features);

  if (vectorCache.size > VECTOR_CACHE_LIMIT) {
    const oldestKey = vectorCache.keys().next().value;
    if (oldestKey) {
      vectorCache.delete(oldestKey);
    }
  }

  return features;
};

export const cosineSimilarity = (first: FeatureVector, second: FeatureVector) => {
  if (first.size === 0 || second.size === 0) {
    return 0;
  }

  let dotProduct = 0;
  let firstMagnitude = 0;
  let secondMagnitude = 0;

  first.forEach((weight, key) => {
    firstMagnitude += weight * weight;
    dotProduct += weight * (second.get(key) || 0);
  });

  second.forEach((weight) => {
    secondMagnitude += weight * weight;
  });

  if (firstMagnitude === 0 || secondMagnitude === 0) {
    return 0;
  }

  return dotProduct / Math.sqrt(firstMagnitude * secondMagnitude);
};

const overlapScore = (first: string[], second: string[]) => {
  const firstSet = new Set(first);
  const secondSet = new Set(second);

  if (firstSet.size === 0 || secondSet.size === 0) {
    return { score: 0, shared: [] as string[] };
  }

  const shared = [...firstSet].filter((item) => secondSet.has(item));
  const denominator = Math.min(firstSet.size, secondSet.size);

  return {
    score: denominator > 0 ? shared.length / denominator : 0,
    shared,
  };
};

export const semanticMatch = (query: string, candidate: string): SemanticMatch => {
  const queryFeatures = buildSemanticFeatures(query);
  const candidateFeatures = buildSemanticFeatures(candidate);
  const semanticScore = cosineSimilarity(queryFeatures, candidateFeatures);
  const entityOverlap = overlapScore(
    extractSemanticEntities(query),
    extractSemanticEntities(candidate)
  );
  const lexicalOverlap = overlapScore(
    tokenizeSemanticText(query),
    tokenizeSemanticText(candidate)
  );
  const score =
    semanticScore * 0.58 +
    entityOverlap.score * 0.28 +
    lexicalOverlap.score * 0.14;

  return {
    score,
    semanticScore,
    entityScore: entityOverlap.score,
    lexicalScore: lexicalOverlap.score,
    sharedEntities: entityOverlap.shared,
    sharedTerms: lexicalOverlap.shared,
  };
};

export const scoreCandidates = <T>(
  query: string,
  candidates: T[],
  getText: (candidate: T) => string
): ScoredCandidate<T>[] =>
  candidates
    .map((item) => ({
      item,
      ...semanticMatch(query, getText(item)),
    }))
    .sort((first, second) => second.score - first.score);

export const getSalientAssociationPhrases = (value: string) => {
  const entities = extractSemanticEntities(value);
  const salientTokens = tokenizeSemanticText(value)
    .filter((token) => token.length >= 4 && !DOMAIN_STOP_WORDS.has(token))
    .slice(0, 8);

  return Array.from(new Set([...entities, ...salientTokens])).slice(0, 12);
};

export const isContextReference = (value: string) => {
  const normalized = normalizeSemanticText(value);
  const tokens = tokenizeSemanticText(value, { includeStopWords: true });

  if (tokens.length === 0) {
    return false;
  }

  return /^(continue|again|same|yes|okay|ok|that|this|that one|this one|that thing|last topic|our discussion)\b/.test(
    normalized
  );
};

export const compactConversationText = (
  messages: Array<{ role?: string; content?: string }> = [],
  limit = 8
) =>
  messages
    .slice(-limit)
    .map((message) => `${message.role || "message"}: ${message.content || ""}`)
    .join(" ")
    .slice(0, 2400);
