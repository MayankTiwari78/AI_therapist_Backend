import {
  buildMemoryRecallResponse,
  buildStrategicResponsePrompt,
  classifyConversationIntent,
} from "../responseStrategyService";

const makeMemory = (overrides: Record<string, unknown> = {}) =>
  ({
    _id: "memory-a",
    userId: "user-a",
    type: "goal",
    title: "Banking exam goal",
    content: "The user is preparing for banking exams.",
    confidenceScore: 0.95,
    importanceScore: 0.85,
    status: "active",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as any);

describe("response strategy service", () => {
  const memories = [
    makeMemory({
      type: "personal_context",
      title: "Name",
      content: "The user's name is Mayank.",
    }),
    makeMemory({
      type: "education",
      title: "B.Tech final year",
      content: "The user is currently in the final year of B.Tech.",
    }),
    makeMemory({
      type: "goal",
      title: "Banking exams",
      content: "The user is preparing for banking exams.",
    }),
    makeMemory({
      type: "project",
      title: "HeroTrack Pro",
      content: "The user is building HeroTrack Pro as a full-stack project.",
    }),
    makeMemory({
      type: "project",
      title: "AI Therapist",
      content: "The user is working on an AI Therapist project.",
    }),
  ];

  it.each([
    "goal",
    "exam",
    "remember",
    "project",
    "HeroTrack",
    "AI Therapist",
    "Who am I?",
    "What do you know about me?",
  ])("routes memory prompt %s to memory assistant mode", (message) => {
    const strategy = classifyConversationIntent({
      message,
      relevantMemories: memories,
    });

    expect(strategy.intent).toBe("memory_recall");
    expect(strategy.mode).toBe("memory_assistant");
  });

  it("does not route emotional exam messages to memory recall", () => {
    const strategy = classifyConversationIntent({
      message: "I feel anxious about my exam tomorrow",
      relevantMemories: memories,
    });

    expect(strategy.intent).toBe("therapy_emotional_support");
    expect(strategy.mode).toBe("therapist");
  });

  it("answers goal recall directly without therapy language", () => {
    const response = buildMemoryRecallResponse({
      message: "goal",
      memories: [
        makeMemory({
          type: "goal",
          title: "Exam preparation",
          content: "The user is preparing for an exam.",
          confidenceScore: 0.7,
          importanceScore: 0.45,
        }),
        makeMemory({
          type: "goal",
          title: "Banking exams",
          content: "The user is preparing for banking exams.",
        }),
      ],
    });

    expect(response).toContain("You're preparing for banking exams.");
    expect(response).not.toContain("preparing for an exam");
    expect(response).toContain("Would you like to review your progress on that?");
    expect(response).not.toContain("wonderful");
    expect(response).not.toContain("feel");
    expect((response.match(/\?/g) || []).length).toBeLessThanOrEqual(1);
  });

  it("deduplicates semantic exam memories before answering recall prompts", () => {
    const response = buildMemoryRecallResponse({
      message: "exam",
      memories: [
        makeMemory({
          type: "goal",
          title: "Generic exam",
          content: "The user is preparing for an exam.",
          confidenceScore: 0.62,
          importanceScore: 0.4,
        }),
        makeMemory({
          type: "goal",
          title: "Banking exam preparation",
          content: "The user is preparing for SBI PO banking exams.",
          confidenceScore: 0.95,
          importanceScore: 0.9,
        }),
      ],
    });

    expect(response).toContain("SBI PO banking exams");
    expect(response).not.toContain("preparing for an exam");
    expect((response.match(/preparing/g) || []).length).toBe(1);
  });

  it.each([
    {
      label: "education",
      message: "studies",
      memories: [
        makeMemory({
          type: "education",
          title: "Study status",
          content: "The user is studying.",
          confidenceScore: 0.82,
          importanceScore: 0.5,
        }),
        makeMemory({
          type: "education",
          title: "B.Tech final year",
          content: "The user is in the final year of B.Tech.",
          confidenceScore: 0.92,
          importanceScore: 0.82,
        }),
      ],
      expected: "final year of B.Tech",
      rejected: ["is studying"],
    },
    {
      label: "goals",
      message: "goal",
      memories: [
        makeMemory({
          type: "goal",
          title: "Exam",
          content: "The user is preparing for an exam.",
        }),
        makeMemory({
          type: "goal",
          title: "Banking exams",
          content: "The user is preparing for banking exams.",
        }),
        makeMemory({
          type: "goal",
          title: "SBI PO",
          content: "The user is preparing for SBI PO.",
          confidenceScore: 0.96,
          importanceScore: 0.92,
        }),
      ],
      expected: "SBI PO",
      rejected: ["preparing for an exam", "banking exams"],
    },
    {
      label: "projects",
      message: "HeroTrack",
      memories: [
        makeMemory({
          type: "project",
          title: "Project",
          content: "The user is working on a project.",
        }),
        makeMemory({
          type: "project",
          title: "HeroTrack Pro",
          content: "The user is building HeroTrack Pro.",
        }),
        makeMemory({
          type: "project",
          title: "HeroTrack Pro stack",
          content:
            "The user is building HeroTrack Pro using Next.js, Express and MongoDB.",
          confidenceScore: 0.96,
          importanceScore: 0.9,
        }),
      ],
      expected: "Next.js, Express and MongoDB",
      rejected: ["working on a project", "building HeroTrack Pro."],
    },
    {
      label: "skills",
      message: "skills",
      memories: [
        makeMemory({
          type: "skill",
          title: "Programming",
          content: "The user knows programming.",
        }),
        makeMemory({
          type: "skill",
          title: "JavaScript",
          content: "The user knows JavaScript.",
        }),
        makeMemory({
          type: "skill",
          title: "Full-stack applications",
          content:
            "The user builds full-stack applications using React, Node.js and MongoDB.",
          confidenceScore: 0.96,
          importanceScore: 0.9,
        }),
      ],
      expected: "React, Node.js and MongoDB",
      rejected: ["knows programming", "knows JavaScript"],
    },
    {
      label: "work",
      message: "placement",
      memories: [
        makeMemory({
          type: "work",
          title: "Placement",
          content: "The user is preparing for placement.",
        }),
        makeMemory({
          type: "work",
          title: "Software engineering placement",
          content:
            "The user is preparing for software engineering placements.",
          confidenceScore: 0.94,
          importanceScore: 0.86,
        }),
      ],
      expected: "software engineering placements",
      rejected: ["preparing for placement."],
    },
    {
      label: "preferences",
      message: "preferences",
      memories: [
        makeMemory({
          type: "preference",
          title: "Coding",
          content: "The user likes coding.",
        }),
        makeMemory({
          type: "preference",
          title: "Backend development",
          content: "The user enjoys backend development.",
          confidenceScore: 0.94,
          importanceScore: 0.82,
        }),
      ],
      expected: "backend development",
      rejected: ["likes coding"],
    },
    {
      label: "identity",
      message: "name",
      memories: [
        makeMemory({
          type: "personal_context",
          title: "Name",
          content: "The user's name is Mayank.",
        }),
        makeMemory({
          type: "personal_context",
          title: "Full name",
          content: "The user's name is Mayank Tiwari.",
          confidenceScore: 0.95,
          importanceScore: 0.88,
        }),
      ],
      expected: "Mayank Tiwari",
      rejected: ["your name is Mayank."],
    },
  ])(
    "returns only the most specific overlapping $label memory",
    ({ message, memories: testMemories, expected, rejected }) => {
      const response = buildMemoryRecallResponse({
        message,
        memories: testMemories,
      });

      expect(response).toContain(expected);
      rejected.forEach((text) => expect(response).not.toContain(text));
    }
  );

  it("summarizes identity memories naturally", () => {
    const response = buildMemoryRecallResponse({
      message: "Who am I?",
      memories,
    });

    expect(response).toContain("From what I remember");
    expect(response).toContain("your name is Mayank");
    expect(response).toContain("final year of B.Tech");
    expect(response).toContain("HeroTrack Pro");
    expect(response.indexOf("your name is Mayank")).toBeLessThan(
      response.indexOf("final year of B.Tech")
    );
    expect(response.indexOf("final year of B.Tech")).toBeLessThan(
      response.indexOf("banking exams")
    );
    expect(response.indexOf("banking exams")).toBeLessThan(
      response.indexOf("HeroTrack Pro")
    );
  });

  it("groups broad project recall naturally", () => {
    const response = buildMemoryRecallResponse({
      message: "project",
      memories,
    });

    expect(response).toContain("projects including HeroTrack Pro and AI Therapist");
    expect(response).not.toContain("You're building HeroTrack Pro. You're working");
  });

  it("keeps entity-specific project recall focused", () => {
    const heroTrackResponse = buildMemoryRecallResponse({
      message: "HeroTrack",
      memories,
    });
    const therapistResponse = buildMemoryRecallResponse({
      message: "AI Therapist",
      memories,
    });

    expect(heroTrackResponse).toContain("HeroTrack Pro");
    expect(heroTrackResponse).not.toContain("AI Therapist project");
    expect(therapistResponse).toContain("AI Therapist project");
    expect(therapistResponse).not.toContain("HeroTrack Pro");
  });

  it("keeps skill journey recall focused on skill memories", () => {
    const response = buildMemoryRecallResponse({
      message: "my coding journey",
      memories: [
        ...memories,
        makeMemory({
          type: "skill",
          title: "Full-stack skills",
          content:
            "The user is learning React, MongoDB, Node.js, and cloud deployment.",
        }),
      ],
    });

    expect(response).toContain("React");
    expect(response).toContain("MongoDB");
    expect(response).not.toContain("banking exams");
  });

  it("routes continuation to memory mode when the recent conversation was memory-focused", () => {
    const strategy = classifyConversationIntent({
      message: "same as before",
      relevantMemories: memories,
      recentMessages: [
        {
          role: "user",
          content: "project",
        },
        {
          role: "assistant",
          content: "You're working on HeroTrack Pro and an AI Therapist project.",
        },
      ],
    });

    expect(strategy.intent).toBe("follow_up");
    expect(strategy.mode).toBe("memory_assistant");
  });

  it.each([
    "career",
    "future",
    "placement prep",
    "backend project",
    "my app",
    "bank exam",
    "competitive exams",
    "my software",
    "my studies",
    "my work",
    "my coding journey",
  ])("uses memory evidence instead of routing keywords for %s", (message) => {
    const strategy = classifyConversationIntent({
      message,
      relevantMemories: memories,
      memoryEvidence: {
        topScore: 0.72,
        selectedCount: 2,
        reasons: ["semantic_similarity", "entity_overlap"],
      },
    });

    expect(strategy.intent).toBe("memory_recall");
    expect(strategy.mode).toBe("memory_assistant");
  });

  it.each(["our discussion", "that thing", "last topic"])(
    "uses recent context for follow-up wording: %s",
    (message) => {
      const strategy = classifyConversationIntent({
        message,
        relevantMemories: memories,
        recentMessages: [
          {
            role: "user",
            content: "Let's talk about HeroTrack Pro deployment.",
          },
          {
            role: "assistant",
            content: "You're working on HeroTrack Pro as a full-stack project.",
          },
        ],
        memoryEvidence: {
          topScore: 0.64,
          selectedCount: 1,
          reasons: ["conversation_context"],
        },
      });

      expect(strategy.intent).toBe("follow_up");
      expect(strategy.mode).toBe("memory_assistant");
    }
  );

  it("keeps non-therapy prompts concise in the generated response prompt", () => {
    const prompt = buildStrategicResponsePrompt({
      systemPrompt: "You are an AI therapist assistant.",
      message: "Can you make a study plan?",
      intent: "planning",
      memoryContext: "",
      analysis: { emotionalState: "neutral" },
      goals: [],
    });

    expect(prompt).toContain("Primary intent: planning");
    expect(prompt).toContain("Do not over-therapize");
    expect(prompt).toContain("Ask at most one short follow-up question");
  });
});
