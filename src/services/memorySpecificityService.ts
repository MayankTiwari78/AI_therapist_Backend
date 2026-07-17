import type { IMemory } from "../models/Memory";
import {
  extractSemanticEntities,
  normalizeSemanticText,
  semanticMatch,
  tokenizeSemanticText,
} from "./semanticEngine";

export type SpecificityMemory = Pick<
  IMemory,
  | "content"
  | "title"
  | "type"
  | "learnedAssociations"
  | "confidenceScore"
  | "importanceScore"
  | "lastUsedAt"
  | "createdAt"
  | "updatedAt"
>;

interface SpecificityProfile {
  rawText: string;
  typeKey: string;
  terms: string[];
  semanticEntities: string[];
  namedEntities: string[];
  meaningSpecificity: number;
  richness: number;
  confidence: number;
  importance: number;
  recency: number;
}

const SMALL_NUMBER = 0.0001;
const SPECIFICITY_EPSILON = 0.025;
const RICHNESS_EPSILON = 0.025;
const BOILERPLATE_TERMS = new Set([
  "the",
  "user",
  "currently",
  "shared",
  "stated",
  "told",
  "tell",
]);

const normalizeWhitespace = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

const unique = <T>(items: T[]) => Array.from(new Set(items));

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

const getTypeKey = (type: unknown) =>
  typeof type === "string" && type.trim()
    ? normalizeSemanticText(type).replace(/\s+/g, "_")
    : "custom";

export const getSpecificityMemoryText = (memory: SpecificityMemory) =>
  normalizeWhitespace(
    `${memory.title || ""} ${memory.content || ""} ${
      memory.learnedAssociations
        ?.map((association) => association.phrase)
        .join(" ") || ""
    }`
  );

const extractNamedEntitySurfaces = (value: string) => {
  const source = normalizeWhitespace(value);
  const matches = source.match(
    /\b(?:[A-Z][A-Za-z0-9+#.]*(?:\s+[A-Z][A-Za-z0-9+#.]*)*|[A-Z]{2,}(?:\s+[A-Z]{2,})*)\b/g
  );

  return unique(
    (matches || [])
      .map((match) => normalizeSemanticText(match))
      .filter((entity) => entity && !BOILERPLATE_TERMS.has(entity))
  );
};

const getInformationTerms = (value: string) =>
  unique(
    tokenizeSemanticText(value)
      .map((term) => normalizeSemanticText(term))
      .filter((term) => term && !BOILERPLATE_TERMS.has(term))
  );

const getSemanticEntities = (value: string) =>
  unique(
    extractSemanticEntities(value).filter(
      (entity) => entity && !BOILERPLATE_TERMS.has(entity)
    )
  );

const dateScore = (memory: SpecificityMemory) => {
  const value = memory.lastUsedAt || memory.updatedAt || memory.createdAt;
  const timestamp = value instanceof Date ? value.getTime() : new Date(value).getTime();

  if (!Number.isFinite(timestamp)) {
    return 0.35;
  }

  const ninetyDays = 1000 * 60 * 60 * 24 * 90;
  return clamp01(1 - (Date.now() - timestamp) / ninetyDays);
};

const overlap = (first: string[], second: string[]) => {
  const firstSet = new Set(first);
  const secondSet = new Set(second);

  if (firstSet.size === 0 || secondSet.size === 0) {
    return { shared: [] as string[], ratio: 0, containment: 0 };
  }

  const shared = [...firstSet].filter((item) => secondSet.has(item));
  const smallerSize = Math.min(firstSet.size, secondSet.size);

  return {
    shared,
    ratio: shared.length / Math.max(firstSet.size, secondSet.size),
    containment: shared.length / smallerSize,
  };
};

const namedTokenOverlap = (first: string[], second: string[]) => {
  const firstTokens = unique(first.flatMap((entity) => tokenizeSemanticText(entity)));
  const secondTokens = unique(second.flatMap((entity) => tokenizeSemanticText(entity)));
  return overlap(firstTokens, secondTokens);
};

export const getMemorySpecificityProfile = (
  memory: SpecificityMemory
): SpecificityProfile => {
  const rawText = getSpecificityMemoryText(memory);
  const contentText = normalizeWhitespace(memory.content || rawText);
  const terms = getInformationTerms(rawText);
  const semanticEntities = getSemanticEntities(rawText);
  const namedEntities = extractNamedEntitySurfaces(contentText);
  const detailMarkers = unique([
    ...(rawText.match(/\b[A-Z]{2,}\b/g)?.map(normalizeSemanticText) || []),
    ...(rawText.match(/\b[A-Za-z]+[0-9]+[A-Za-z0-9]*\b/g)?.map(normalizeSemanticText) || []),
    ...(rawText.match(/\b\d+(?:\.\d+)?\b/g)?.map(normalizeSemanticText) || []),
  ]).length;
  const contentLength = normalizeWhitespace(memory.content || "").length;
  const confidence =
    typeof memory.confidenceScore === "number" ? memory.confidenceScore : 0.7;
  const importance =
    typeof memory.importanceScore === "number" ? memory.importanceScore : 0.5;
  const richness =
    Math.min(0.48, terms.length * 0.035) +
    Math.min(0.22, contentLength / 700) +
    Math.min(0.18, semanticEntities.length * 0.04) +
    Math.min(0.12, detailMarkers * 0.04);
  const meaningSpecificity =
    Math.min(0.36, namedEntities.length * 0.12) +
    Math.min(0.3, semanticEntities.length * 0.05) +
    Math.min(0.22, terms.length * 0.025) +
    Math.min(0.12, detailMarkers * 0.04);

  return {
    rawText,
    typeKey: getTypeKey(memory.type),
    terms,
    semanticEntities,
    namedEntities,
    meaningSpecificity,
    richness,
    confidence,
    importance,
    recency: dateScore(memory),
  };
};

const isLowInformationProfile = (profile: SpecificityProfile) =>
  profile.meaningSpecificity < 0.3 ||
  (profile.namedEntities.length === 0 &&
    profile.semanticEntities.length <= 2 &&
    profile.terms.length <= 4);

export const compareMemoriesBySpecificity = (
  first: SpecificityMemory,
  second: SpecificityMemory
) => {
  const firstProfile = getMemorySpecificityProfile(first);
  const secondProfile = getMemorySpecificityProfile(second);
  const comparisons = [
    firstProfile.meaningSpecificity - secondProfile.meaningSpecificity,
    firstProfile.namedEntities.length - secondProfile.namedEntities.length,
    firstProfile.richness - secondProfile.richness,
    firstProfile.confidence - secondProfile.confidence,
    firstProfile.importance - secondProfile.importance,
    firstProfile.recency - secondProfile.recency,
  ];

  for (const comparison of comparisons) {
    if (Math.abs(comparison) > SPECIFICITY_EPSILON) {
      return comparison;
    }
  }

  return firstProfile.rawText.length - secondProfile.rawText.length;
};

const hasStrongEntityConflict = (
  first: SpecificityProfile,
  second: SpecificityProfile
) => {
  if (first.namedEntities.length === 0 || second.namedEntities.length === 0) {
    return false;
  }

  const namedOverlap = namedTokenOverlap(first.namedEntities, second.namedEntities);
  const bothSpecific =
    !isLowInformationProfile(first) && !isLowInformationProfile(second);

  return bothSpecific && namedOverlap.containment === 0;
};

export const areMemoriesSemanticallyOverlapping = (
  first: SpecificityMemory,
  second: SpecificityMemory,
  query = ""
) => {
  const firstProfile = getMemorySpecificityProfile(first);
  const secondProfile = getMemorySpecificityProfile(second);
  const sameType = firstProfile.typeKey === secondProfile.typeKey;
  const match = semanticMatch(firstProfile.rawText, secondProfile.rawText);
  const termOverlap = overlap(firstProfile.terms, secondProfile.terms);
  const entityOverlap = overlap(
    firstProfile.semanticEntities,
    secondProfile.semanticEntities
  );
  const namedOverlap = namedTokenOverlap(
    firstProfile.namedEntities,
    secondProfile.namedEntities
  );
  const specificityGap = Math.abs(
    firstProfile.meaningSpecificity - secondProfile.meaningSpecificity
  );
  const richnessGap = Math.abs(firstProfile.richness - secondProfile.richness);
  const oneLowInformation =
    isLowInformationProfile(firstProfile) || isLowInformationProfile(secondProfile);
  const queryText = normalizeSemanticText(query);
  const queryEvidence = queryText
    ? Math.min(
        semanticMatch(queryText, firstProfile.rawText).score,
        semanticMatch(queryText, secondProfile.rawText).score
      )
    : 0;

  if (hasStrongEntityConflict(firstProfile, secondProfile)) {
    return false;
  }

  if (match.score >= 0.7) {
    return true;
  }

  if (
    namedOverlap.containment > 0 &&
    (match.score >= 0.2 || termOverlap.containment >= 0.34)
  ) {
    return true;
  }

  if (
    entityOverlap.containment >= 0.6 &&
    (match.score >= 0.2 || termOverlap.containment >= 0.45)
  ) {
    return true;
  }

  if (termOverlap.containment >= 0.72 && match.score >= 0.14) {
    return true;
  }

  if (
    sameType &&
    oneLowInformation &&
    (specificityGap > 0.08 || richnessGap > RICHNESS_EPSILON) &&
    (queryText.length > 0 ||
      match.score > 0.06 ||
      termOverlap.shared.length > 0)
  ) {
    return true;
  }

  if (
    sameType &&
    specificityGap > 0.18 &&
    richnessGap > 0.08 &&
    (queryEvidence > 0.05 ||
      termOverlap.containment >= 0.25 ||
      entityOverlap.containment > 0)
  ) {
    return true;
  }

  return false;
};

export const selectMostSpecificOverlappingMemories = <
  TMemory extends SpecificityMemory
>(
  memories: TMemory[],
  options: { query?: string; limit?: number } = {}
) => {
  const selected: TMemory[] = [];

  memories.forEach((memory) => {
    const duplicateIndexes = selected
      .map((existing, index) =>
        areMemoriesSemanticallyOverlapping(existing, memory, options.query)
          ? index
          : -1
      )
      .filter((index) => index >= 0);

    if (duplicateIndexes.length === 0) {
      selected.push(memory);
      return;
    }

    const insertionIndex = Math.min(...duplicateIndexes);
    const group = [memory, ...duplicateIndexes.map((index) => selected[index])];
    const best = [...group].sort((first, second) =>
      compareMemoriesBySpecificity(second, first)
    )[0];

    duplicateIndexes
      .sort((first, second) => second - first)
      .forEach((index) => selected.splice(index, 1));
    selected.splice(insertionIndex, 0, best);
  });

  return typeof options.limit === "number"
    ? selected.slice(0, Math.max(1, options.limit))
    : selected;
};
