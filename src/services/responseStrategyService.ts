import type { IMemory } from "../models/Memory";
import {
  compareMemoriesBySpecificity,
  getMemorySpecificityProfile,
  selectMostSpecificOverlappingMemories,
} from "./memorySpecificityService";
import {
  compactConversationText,
  extractSemanticEntities,
  isContextReference,
  normalizeSemanticText,
  scoreCandidates,
  semanticMatch,
  tokenizeSemanticText,
} from "./semanticEngine";

export type ConversationIntent =
  | "memory_recall"
  | "therapy_emotional_support"
  | "advice_guidance"
  | "information"
  | "casual_conversation"
  | "follow_up"
  | "greeting"
  | "planning"
  | "goal_review"
  | "progress_review";

export type ResponseMode = "memory_assistant" | "therapist" | "general";

export interface StrategyMessage {
  role?: string;
  content?: string;
}

export interface MemoryEvidence {
  topScore?: number;
  selectedCount?: number;
  reasons?: string[];
}

export interface ResponseStrategy {
  intent: ConversationIntent;
  mode: ResponseMode;
  confidence: number;
  signals: {
    semanticIntent: ConversationIntent;
    semanticScore: number;
    memoryEvidenceScore: number;
    patternBoost: number;
    contextScore: number;
  };
}

interface IntentPrototype {
  intent: ConversationIntent;
  mode: ResponseMode;
  examples: string;
}

type StrategyMemory = Pick<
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

const INTENT_PROTOTYPES: IntentPrototype[] = [
  {
    intent: "memory_recall",
    mode: "memory_assistant",
    examples:
      "The user is asking what I remember about them, asking about a saved personal fact, project, goal, study detail, work detail, skill, or a short named thing from their life.",
  },
  {
    intent: "therapy_emotional_support",
    mode: "therapist",
    examples:
      "The user is sharing distress, anxiety, sadness, overwhelm, fear, emotional pain, loneliness, risk, or asking for emotional support.",
  },
  {
    intent: "advice_guidance",
    mode: "general",
    examples:
      "The user wants advice, guidance, suggestions, a recommendation, help deciding, or what to do next.",
  },
  {
    intent: "information",
    mode: "general",
    examples:
      "The user asks for an explanation, definition, factual answer, comparison, or how something works.",
  },
  {
    intent: "casual_conversation",
    mode: "general",
    examples:
      "The user is making small talk, acknowledging, thanking, reacting casually, or chatting without a task.",
  },
  {
    intent: "follow_up",
    mode: "general",
    examples:
      "The user is referring to the previous message or topic with a continuation, agreement, pronoun, or incomplete phrase.",
  },
  {
    intent: "greeting",
    mode: "general",
    examples:
      "The user is greeting me, starting the conversation, or saying hello.",
  },
  {
    intent: "planning",
    mode: "general",
    examples:
      "The user wants a plan, schedule, routine, roadmap, checklist, or a concrete next-step structure.",
  },
  {
    intent: "goal_review",
    mode: "general",
    examples:
      "The user wants to review goals, priorities, preparation goals, or what they are trying to achieve.",
  },
  {
    intent: "progress_review",
    mode: "general",
    examples:
      "The user asks about progress, status, how far they have come, what changed, or where they stand.",
  },
];

const PATTERN_BOOSTS: Array<{
  intent: ConversationIntent;
  mode?: ResponseMode;
  pattern: RegExp;
  boost: number;
}> = [
  {
    intent: "therapy_emotional_support",
    mode: "therapist",
    pattern:
      /\b(i feel|i am feeling|i'm feeling|anxious|panic|overwhelmed|hopeless|self harm|suicide|cant handle|can't handle)\b/i,
    boost: 0.38,
  },
  {
    intent: "memory_recall",
    mode: "memory_assistant",
    pattern:
      /\b(remember|memory|memories|recall|who am i|what do you know about me|what have i told you)\b/i,
    boost: 0.24,
  },
  {
    intent: "follow_up",
    pattern: /^(continue|again|same|yes|okay|ok|that|this|that one|this one|that thing|last topic|our discussion)\??$/i,
    boost: 0.22,
  },
  {
    intent: "greeting",
    pattern: /^(hi|hello|hey|good morning|good evening)\b/i,
    boost: 0.18,
  },
];

const TYPE_LABELS: Record<string, string> = {
  personal_context: "personal context",
  goal: "goals",
  education: "education",
  project: "projects",
  work: "work",
  skill: "skills",
  preference: "preferences",
  relationship: "relationships",
  hobby: "hobbies",
  health: "health",
  coping_strategy: "coping strategies",
  stress_trigger: "stress triggers",
  language_preference: "language preferences",
};

const TYPE_WEIGHT: Record<string, number> = {
  personal_context: 0.88,
  goal: 0.84,
  project: 0.8,
  education: 0.76,
  work: 0.72,
  skill: 0.7,
};

const MEMORY_TYPE_HINTS: Record<string, string> = {
  personal_context: "identity background profile facts about the user",
  goal: "future aims goals preparation priorities progress focus",
  education: "studies learning school college degree exams academic life",
  work: "career job placement resume interview professional work",
  project: "software app project product build implementation",
  skill: "skills coding technology tools stack programming",
  preference: "preferences likes dislikes style language",
  relationship: "family friends relationships people support",
  hobby: "hobbies interests activities outside work",
};

const getMemoryTypeKey = (type: unknown) =>
  typeof type === "string" && type.trim()
    ? normalizeSemanticText(type).replace(/\s+/g, "_")
    : "custom";

const getMemoryTypeLabel = (type: unknown) =>
  TYPE_LABELS[getMemoryTypeKey(type)] ||
  getMemoryTypeKey(type).replace(/_/g, " ");

const memoryText = (memory: StrategyMemory) =>
  `${getMemoryTypeLabel(memory.type)} ${
    MEMORY_TYPE_HINTS[getMemoryTypeKey(memory.type)] || ""
  } ${memory.title} ${memory.content} ${
    memory.learnedAssociations
      ?.map((association) => association.phrase)
      .join(" ") || ""
  }`;

const rawMemoryText = (memory: StrategyMemory) =>
  `${memory.title} ${memory.content} ${
    memory.learnedAssociations
      ?.map((association) => association.phrase)
      .join(" ") || ""
  }`;

const topSemanticIntent = (message: string, contextText: string) => {
  const target = `${message} ${contextText}`.trim();
  const scored = scoreCandidates(
    target,
    INTENT_PROTOTYPES,
    (prototype) => prototype.examples
  );
  const top = scored[0];

  return {
    prototype: top.item,
    score: top.score,
  };
};

const getPatternBoost = (
  message: string
): { intent: ConversationIntent; mode?: ResponseMode; boost: number } => {
  const normalized = normalizeSemanticText(message);
  const boosts = PATTERN_BOOSTS.filter(({ pattern }) => pattern.test(normalized));

  return boosts.reduce(
    (best, boost) => (boost.boost > best.boost ? boost : best),
    {
      intent: "casual_conversation" as ConversationIntent,
      boost: 0,
    }
  );
};

const getMemoryEvidenceScore = (
  message: string,
  relevantMemories: StrategyMemory[],
  evidence?: MemoryEvidence
) => {
  if (typeof evidence?.topScore === "number") {
    return Math.min(1, evidence.topScore);
  }

  if (relevantMemories.length === 0) {
    return 0;
  }

  const topMatch = scoreCandidates(message, relevantMemories, memoryText)[0];
  return Math.min(1, topMatch.score + Math.min(0.18, relevantMemories.length * 0.04));
};

const getContextScore = (
  message: string,
  recentMessages: StrategyMessage[] = []
) => {
  if (recentMessages.length === 0) {
    return 0;
  }

  const contextText = compactConversationText(recentMessages, 4);
  const match = semanticMatch(message, contextText);

  return isContextReference(message) ? Math.max(0.5, match.score) : match.score;
};

const chooseMode = ({
  intent,
  semanticMode,
  memoryEvidenceScore,
  contextScore,
  relevantMemories,
}: {
  intent: ConversationIntent;
  semanticMode: ResponseMode;
  memoryEvidenceScore: number;
  contextScore: number;
  relevantMemories: StrategyMemory[];
}) => {
  if (intent === "therapy_emotional_support") {
    return "therapist";
  }

  if (
    intent === "memory_recall" ||
    (intent === "follow_up" && memoryEvidenceScore >= 0.3 && relevantMemories.length > 0) ||
    (contextScore >= 0.55 && relevantMemories.length > 0)
  ) {
    return "memory_assistant";
  }

  return semanticMode === "therapist" ? "therapist" : "general";
};

export const classifyConversationIntent = ({
  message,
  recentMessages = [],
  relevantMemories = [],
  memoryEvidence,
}: {
  message: string;
  recentMessages?: StrategyMessage[];
  relevantMemories?: StrategyMemory[];
  memoryEvidence?: MemoryEvidence;
}): ResponseStrategy => {
  const contextText = isContextReference(message)
    ? compactConversationText(recentMessages, 6)
    : "";
  const semantic = topSemanticIntent(message, contextText);
  const patternBoost = getPatternBoost(message);
  const memoryEvidenceScore = getMemoryEvidenceScore(
    `${message} ${contextText}`.trim(),
    relevantMemories,
    memoryEvidence
  );
  const contextScore = getContextScore(message, recentMessages);
  const combinedScores = new Map<ConversationIntent, number>();

  INTENT_PROTOTYPES.forEach((prototype) => {
    const score = semanticMatch(
      `${message} ${contextText}`.trim(),
      prototype.examples
    ).score;
    combinedScores.set(prototype.intent, score);
  });

  combinedScores.set(
    patternBoost.intent,
    (combinedScores.get(patternBoost.intent) || 0) + patternBoost.boost
  );
  combinedScores.set(
    "memory_recall",
    (combinedScores.get("memory_recall") || 0) + memoryEvidenceScore * 0.62
  );

  if (isContextReference(message)) {
    combinedScores.set(
      "follow_up",
      (combinedScores.get("follow_up") || 0) + Math.max(0.52, contextScore * 0.6)
    );
  }

  let [intent, score] = [...combinedScores.entries()].sort(
    (first, second) => second[1] - first[1]
  )[0];
  const explicitRecall = /\b(remember|memory|memories|recall|who am i|what do you know about me|what have i told you)\b/i.test(
    message
  );

  if (isContextReference(message) && !explicitRecall) {
    intent = "follow_up";
    score = Math.max(score, combinedScores.get("follow_up") || 0.52);
  }
  const prototype = INTENT_PROTOTYPES.find((item) => item.intent === intent);
  const mode = chooseMode({
    intent,
    semanticMode: patternBoost.mode || prototype?.mode || semantic.prototype.mode,
    memoryEvidenceScore,
    contextScore,
    relevantMemories,
  });

  return {
    intent,
    mode,
    confidence: Math.max(0.35, Math.min(0.98, score)),
    signals: {
      semanticIntent: semantic.prototype.intent,
      semanticScore: semantic.score,
      memoryEvidenceScore,
      patternBoost: patternBoost.boost,
      contextScore,
    },
  };
};

const normalizeWhitespace = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

const humanizeMemory = (memory: StrategyMemory) => {
  const content = normalizeWhitespace(memory.content).replace(/\.$/, "");
  const replacements: Array<[RegExp, string]> = [
    [/^the user's name is\s+/i, "your name is "],
    [/^the user is named\s+/i, "your name is "],
    [/^the user is currently\s+/i, "you're currently "],
    [/^the user is\s+/i, "you're "],
    [/^the user has\s+/i, "you have "],
    [/^the user wants to\s+/i, "you want to "],
    [/^the user wants\s+/i, "you want "],
    [/^the user is preparing for\s+/i, "you're preparing for "],
    [/^the user is working on\s+/i, "you're working on "],
    [/^the user is building\s+/i, "you're building "],
    [/^the user builds\s+/i, "you build "],
    [/^the user knows\s+/i, "you know "],
    [/^the user likes\s+/i, "you like "],
    [/^the user enjoys\s+/i, "you enjoy "],
    [/^the user prefers\s+/i, "you prefer "],
    [/^the user shared that\s+/i, ""],
    [/^the user stated that\s+/i, ""],
    [/^the user told me that\s+/i, ""],
  ];

  const transformed = replacements.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    content
  );

  if (/^(you|your|youre|you're)\b/i.test(transformed)) {
    return transformed;
  }

  return transformed.charAt(0).toLowerCase() + transformed.slice(1);
};

const unique = <T>(items: T[]) => Array.from(new Set(items));

const joinNaturally = (items: string[]) => {
  const cleanItems = unique(items.filter(Boolean));

  if (cleanItems.length === 0) {
    return "";
  }

  if (cleanItems.length === 1) {
    return cleanItems[0];
  }

  if (cleanItems.length === 2) {
    return `${cleanItems[0]} and ${cleanItems[1]}`;
  }

  return `${cleanItems.slice(0, -1).join(", ")}, and ${
    cleanItems[cleanItems.length - 1]
  }`;
};

const capitalizeSentence = (value: string) =>
  value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : value;

const joinAsSentences = (facts: string[]) =>
  facts
    .filter(Boolean)
    .map((fact, index) => (index === 0 ? fact : capitalizeSentence(fact)))
    .join(". ")
    .replace(/\.+$/g, "");

const memoryQualityScore = (memory: StrategyMemory) => {
  const profile = getMemorySpecificityProfile(memory);

  return (
    profile.meaningSpecificity * 0.34 +
    profile.richness * 0.26 +
    profile.confidence * 0.16 +
    profile.importance * 0.16 +
    profile.recency * 0.08
  );
};

const IDENTITY_ORDER: Record<string, number> = {
  personal_context: 0,
  education: 1,
  work: 2,
  goal: 2,
  project: 3,
  skill: 4,
  preference: 5,
  hobby: 5,
  relationship: 6,
  health: 7,
};

const identityPriority = (memory: StrategyMemory) => {
  const text = normalizeSemanticText(`${memory.title} ${memory.content}`);
  const base = IDENTITY_ORDER[getMemoryTypeKey(memory.type)] ?? 8;
  return /\bname\b/.test(text) ? -1 : base;
};

const isIdentityRecall = (message: string) => {
  const normalized = normalizeSemanticText(message);
  return (
    /\b(who am i|what do you know about me|about me)\b/i.test(normalized) ||
    semanticMatch(
      normalized,
      "who am i what do you know about me my identity personal profile"
    ).score > 0.26
  );
};

const isRememberRecall = (message: string) =>
  /\b(remember|memory|memories|recall)\b/i.test(normalizeSemanticText(message));

const orderMemoriesForRecallResponse = (
  message: string,
  memories: StrategyMemory[]
) => {
  if (!isIdentityRecall(message)) {
    return memories;
  }

  return [...memories].sort((first, second) => {
    const priorityDelta = identityPriority(first) - identityPriority(second);
    if (priorityDelta !== 0) {
      return priorityDelta;
    }

    return memoryQualityScore(second) - memoryQualityScore(first);
  });
};

const getReadableProjectName = (memory: StrategyMemory) => {
  const title = normalizeWhitespace(memory.title);

  if (title && !/^(project|software project|app|application|my app)$/i.test(title)) {
    return title;
  }

  const entity = extractSemanticEntities(`${memory.title} ${memory.content}`)[0];
  return entity ? capitalizeSentence(entity) : "";
};

const buildProjectFact = (projectMemories: StrategyMemory[]) => {
  const projectNames = [...projectMemories]
    .sort((first, second) => compareMemoriesBySpecificity(second, first))
    .map(getReadableProjectName)
    .filter(Boolean);

  if (projectNames.length > 1) {
    return `you're working on projects including ${joinNaturally(projectNames)}`;
  }

  return projectMemories[0] ? humanizeMemory(projectMemories[0]) : "";
};

const buildIdentityFacts = (memories: StrategyMemory[]) => {
  const projectMemories = memories.filter(
    (memory) => getMemoryTypeKey(memory.type) === "project"
  );
  const projectFact = buildProjectFact(projectMemories);
  let insertedProjects = false;

  return memories
    .map((memory) => {
      const isProject = getMemoryTypeKey(memory.type) === "project";

      if (isProject) {
        if (insertedProjects) {
          return "";
        }

        insertedProjects = true;
        return projectFact;
      }

      return humanizeMemory(memory);
    })
    .filter(Boolean)
    .slice(0, 7);
};

const isBroadProjectRecall = (
  message: string,
  memories: StrategyMemory[],
  recentMessages: StrategyMessage[] = []
) => {
  const contextText = isContextReference(message)
    ? compactConversationText(recentMessages, 4)
    : "";
  const normalized = normalizeSemanticText(`${message} ${contextText}`);
  const projectMemories = memories.filter(
    (memory) => getMemoryTypeKey(memory.type) === "project"
  );
  const queryEntities = isContextReference(message)
    ? []
    : extractSemanticEntities(message).filter(
        (entity) => !["project", "software", "application"].includes(entity)
      );

  return (
    projectMemories.length > 1 &&
    queryEntities.length === 0 &&
    semanticMatch(normalized, "project projects app software application").score >
      0.22
  );
};

const categorizeMemories = (memories: Pick<IMemory, "type">[]) =>
  unique(memories.map((memory) => getMemoryTypeLabel(memory.type))).filter(
    Boolean
  );

const isBroadRecall = (message: string) =>
  /\b(remember|memory|memories|recall|who am i|what do you know|about me)\b/i.test(
    normalizeSemanticText(message)
  );

const selectMemoriesForRecall = ({
  message,
  memories,
  recentMessages = [],
}: {
  message: string;
  memories: StrategyMemory[];
  recentMessages?: StrategyMessage[];
}) => {
  if (memories.length === 0 || isBroadRecall(message)) {
    return memories;
  }

  const contextText = isContextReference(message)
    ? compactConversationText(recentMessages, 4)
    : "";
  const query = `${message} ${contextText}`.trim();
  const entities = extractSemanticEntities(query);
  const scored = scoreCandidates(query, memories, memoryText).map((candidate) => {
    const typeKey = getMemoryTypeKey(candidate.item.type);
    const typeWeight = TYPE_WEIGHT[typeKey] || 0.45;
    const typeIntentScore = semanticMatch(
      query,
      `${getMemoryTypeLabel(candidate.item.type)} ${
        MEMORY_TYPE_HINTS[typeKey] || ""
      }`
    ).score;
    const entityLift = entities.length > 0 ? candidate.entityScore * 0.25 : 0;
    const rawMatch = semanticMatch(query, rawMemoryText(candidate.item));

    return {
      ...candidate,
      rawMatch,
      score:
        candidate.score +
        rawMatch.score * 0.18 +
        typeIntentScore * 0.35 +
        typeWeight * 0.08 +
        entityLift,
    };
  });
  const directMatches = scored.filter(
    (candidate) =>
      candidate.rawMatch.sharedEntities.length > 0 ||
      candidate.rawMatch.sharedTerms.length > 0
  );
  const scoredTopScore = scored[0]?.score || 0;
  const directWindow = isContextReference(message) ? 0.24 : 0.26;
  const candidates =
    directMatches.length > 0
      ? scored.filter(
          (candidate) =>
            directMatches.includes(candidate) ||
            candidate.score >= scoredTopScore - directWindow
        )
      : scored;
  const topScore = candidates[0]?.score || 0;
  const minimumScore = directMatches.length > 0 ? 0.06 : 0.18;
  const scoreWindow = directMatches.length > 0 ? directWindow : 0.12;
  const selected = candidates
    .filter((candidate) => candidate.score >= Math.max(minimumScore, topScore - scoreWindow))
    .slice(0, 5)
    .map((candidate) => candidate.item);

  return selected.length > 0 ? selected : memories.slice(0, 5);
};

const expandContextRecallMemories = ({
  message,
  selectedMemories,
  memories,
  recentMessages = [],
}: {
  message: string;
  selectedMemories: StrategyMemory[];
  memories: StrategyMemory[];
  recentMessages?: StrategyMessage[];
}) => {
  if (!isContextReference(message) || memories.length === 0) {
    return selectedMemories;
  }

  const contextText = compactConversationText(recentMessages, 4);
  if (!contextText) {
    return selectedMemories;
  }

  const contextMatches = scoreCandidates(
    contextText,
    memories,
    rawMemoryText
  )
    .filter(
      (candidate) =>
        candidate.score >= 0.18 &&
        (candidate.sharedEntities.length > 0 || candidate.sharedTerms.length >= 2)
    )
    .slice(0, 5)
    .map((candidate) => candidate.item);

  return unique([...selectedMemories, ...contextMatches]);
};

const getQuestionFollowUp = (
  message: string,
  memories: StrategyMemory[]
) => {
  const query = `${message} ${memories.map(memoryText).join(" ")}`;
  const goals = semanticMatch(query, "goals progress preparation priorities").score;
  const plans = semanticMatch(query, "planning schedule study session next steps").score;
  const projects = semanticMatch(query, "project app software build continue").score;

  if (goals >= plans && goals >= projects && goals > 0.12) {
    return "Would you like to review your progress on that?";
  }

  if (plans >= projects && plans > 0.12) {
    return "Need help planning the next step?";
  }

  if (projects > 0.12) {
    return "Want to continue from that?";
  }

  return "";
};

export const buildMemoryRecallResponse = ({
  message,
  memories,
  recentMessages = [],
}: {
  message: string;
  memories: StrategyMemory[];
  recentMessages?: StrategyMessage[];
}) => {
  const initiallySelectedMemories = selectMemoriesForRecall({
    message,
    memories,
    recentMessages,
  });
  const specificityQuery = `${message} ${
    isContextReference(message) ? compactConversationText(recentMessages, 4) : ""
  }`.trim();
  const selectedMemories = orderMemoriesForRecallResponse(
    message,
    selectMostSpecificOverlappingMemories(
      expandContextRecallMemories({
        message,
        selectedMemories: initiallySelectedMemories,
        memories,
        recentMessages,
      }),
      { query: specificityQuery }
    )
  );

  if (selectedMemories.length === 0) {
    return "I don't have anything saved about that yet.";
  }

  if (isRememberRecall(message)) {
    const categories = categorizeMemories(selectedMemories);
    return `Yes. I remember several things you've shared with me, including your ${joinNaturally(
      categories.slice(0, 5)
    )}.`;
  }

  if (isIdentityRecall(message)) {
    const facts = buildIdentityFacts(selectedMemories);
    return `From what I remember, ${joinAsSentences(facts)}.`;
  }

  if (isBroadProjectRecall(message, selectedMemories, recentMessages)) {
    const projectFact = buildProjectFact(
      selectedMemories.filter(
        (memory) => getMemoryTypeKey(memory.type) === "project"
      )
    );
    const followUp = getQuestionFollowUp(message, selectedMemories);
    const answer = `${capitalizeSentence(projectFact)}.`;
    return followUp ? `${answer}\n\n${followUp}` : answer;
  }

  const facts = selectedMemories.slice(0, 5).map(humanizeMemory);
  const directAnswer =
    facts.length > 1
      ? `${capitalizeSentence(joinAsSentences(facts.slice(0, 3)))}.`
      : `${facts[0].charAt(0).toUpperCase()}${facts[0].slice(1)}.`;
  const followUp = getQuestionFollowUp(message, selectedMemories);

  return followUp ? `${directAnswer}\n\n${followUp}` : directAnswer;
};

export const buildStrategicResponsePrompt = ({
  systemPrompt,
  message,
  intent,
  memoryContext,
  conversationContext = "",
  analysis,
  goals,
}: {
  systemPrompt: string;
  message: string;
  intent: ConversationIntent;
  memoryContext: string;
  conversationContext?: string;
  analysis: unknown;
  goals: unknown;
}) => {
  const modeInstruction =
    intent === "therapy_emotional_support"
      ? `Use the Therapist personality. Be empathetic, reflective, and supportive. Use therapeutic techniques only when they fit the user's emotional need.`
      : `Use the Memory Assistant/general conversation personality. Be concise, natural, and practical. Do not use CBT-style reflection, validation paragraphs, coping techniques, or therapy framing unless the user is asking for emotional support. Ask at most one short follow-up question.`;

  return `${systemPrompt}

RESPONSE STRATEGY:
- Primary intent: ${intent}
- ${modeInstruction}
- Keep the response matched to the user's actual request.
- Do not over-therapize memory, factual, casual, planning, or informational prompts.

${memoryContext ? `${memoryContext}\n\n` : ""}${
    conversationContext ? `${conversationContext}\n\n` : ""
  }Context:
Message: ${message}
Analysis: ${JSON.stringify(analysis)}
Goals: ${JSON.stringify(goals)}

Write the assistant response now.`;
};
