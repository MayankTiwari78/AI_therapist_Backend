jest.mock("../../models/Memory", () => ({
  MEMORY_TYPES: [
    "personal_context",
    "goal",
    "preference",
    "project",
    "education",
    "work",
    "relationship",
    "skill",
    "hobby",
    "health",
    "custom",
    "stress_trigger",
    "coping_strategy",
    "important_event",
    "language_preference",
  ],
  MEMORY_STATUSES: ["active", "archived"],
  Memory: {
    find: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findOneAndDelete: jest.fn(),
    deleteMany: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
  },
}));

jest.mock("../../models/User", () => ({
  User: {
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findOne: jest.fn(),
  },
}));

const mockSessionConstructor = jest
  .fn()
  .mockImplementation(function Session(this: any) {
  this.save = jest.fn().mockResolvedValue(this);
});

jest.mock("../../models/Session", () => ({
  Session: mockSessionConstructor,
}));

jest.mock("bcryptjs", () => ({
  compare: jest.fn(),
  hash: jest.fn(),
}));

jest.mock("jsonwebtoken", () => ({
  sign: jest.fn(() => "jwt-token"),
  verify: jest.fn(),
}));

jest.mock("../../utils/gemini", () => ({
  generateGeminiText: jest.fn(),
  parseGeminiJson: jest.fn((text: string, fallback: unknown) => {
    try {
      return JSON.parse(text);
    } catch {
      return fallback;
    }
  }),
}));

jest.mock("../../utils/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

import bcrypt from "bcryptjs";
import { login } from "../../controllers/authController";
import { Memory } from "../../models/Memory";
import { User } from "../../models/User";
import { generateGeminiText } from "../../utils/gemini";
import {
  buildTherapyResponsePrompt,
  clearAllUserMemories,
  deleteMemory,
  extractMemoriesFromConversation,
  filterValidExtractedMemories,
  formatMemoryContextBlock,
  getRelevantMemories,
  saveOrUpdateMemories,
  updateMemory,
} from "../memoryService";

const mockMemoryEnabled = (enabled: boolean) => {
  (User.findById as jest.Mock).mockReturnValue({
    select: jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue({ memoryEnabled: enabled }),
    }),
  });
};

const mockFindResult = (result: any[]) => {
  const query = {
    sort: jest.fn().mockResolvedValue(result),
    limit: jest.fn().mockResolvedValue(result),
  };
  (Memory.find as jest.Mock).mockReturnValue(query);
  return query;
};

const makeMemory = (overrides: Record<string, unknown> = {}) => {
  const memory: any = {
    _id: "memory-a",
    userId: "user-a",
    type: "goal",
    title: "SBI PO preparation",
    content: "The user is preparing for the SBI PO exam.",
    confidenceScore: 0.95,
    importanceScore: 0.85,
    status: "active",
    createdAt: new Date(),
    updatedAt: new Date(),
    save: jest.fn(),
    ...overrides,
  };

  memory.save.mockResolvedValue(memory);
  return memory;
};

const mockResponse = () => {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status: jest.fn((code: number) => {
      res.statusCode = code;
      return res;
    }),
    json: jest.fn((body: unknown) => {
      res.body = body;
      return res;
    }),
  };

  return res;
};

describe("AI Memory service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMemoryEnabled(true);
    (Memory.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 0 });
  });

  it("prevents User A from reading User B memories by querying with User A ownership", async () => {
    mockFindResult([]);

    await getRelevantMemories("user-a", "I feel anxious about exams");

    expect(Memory.find).toHaveBeenCalledWith({
      userId: "user-a",
      status: "active",
    });
  });

  it("prevents User A from editing User B memory by requiring ownership in the update filter", async () => {
    (Memory.findOneAndUpdate as jest.Mock).mockResolvedValue(null);

    await updateMemory("user-a", "memory-b", {
      title: "Exam plan",
      content: "The user is preparing a study plan for an exam.",
    });

    expect(Memory.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: "memory-b", userId: "user-a" },
      expect.any(Object),
      expect.any(Object)
    );
  });

  it("prevents User A from deleting User B memory by requiring ownership in the delete filter", async () => {
    (Memory.findOneAndDelete as jest.Mock).mockResolvedValue(null);

    await deleteMemory("user-a", "memory-b");

    expect(Memory.findOneAndDelete).toHaveBeenCalledWith({
      _id: "memory-b",
      userId: "user-a",
    });
  });

  it("merges duplicate memories instead of creating another active record", async () => {
    const existing = makeMemory();
    mockFindResult([existing]);

    await saveOrUpdateMemories({
      userId: "user-a",
      sourceSessionId: "session-a",
      memories: [
        {
          type: "goal",
          title: "SBI PO exam preparation",
          content: "The user is preparing for the SBI PO exam.",
          confidenceScore: 0.9,
          importanceScore: 0.8,
        },
      ],
    });

    expect(existing.save).toHaveBeenCalled();
    expect(Memory.create).not.toHaveBeenCalled();
  });

  it("does not retrieve memories when memory is disabled", async () => {
    mockMemoryEnabled(false);

    const memories = await getRelevantMemories("user-a", "exam stress");

    expect(memories).toEqual([]);
    expect(Memory.find).not.toHaveBeenCalled();
  });

  it("does not extract or save memories when memory is disabled", async () => {
    mockMemoryEnabled(false);

    const extracted = await extractMemoriesFromConversation({
      userId: "user-a",
      userMessage: "I am preparing for SBI PO.",
    });
    const saved = await saveOrUpdateMemories({
      userId: "user-a",
      memories: [
        {
          type: "goal",
          title: "SBI PO preparation",
          content: "The user is preparing for SBI PO.",
          confidenceScore: 0.95,
          importanceScore: 0.85,
        },
      ],
    });

    expect(extracted).toEqual([]);
    expect(saved).toEqual([]);
    expect(generateGeminiText).not.toHaveBeenCalled();
    expect(Memory.create).not.toHaveBeenCalled();
  });

  it("rejects low-confidence memories", () => {
    const result = filterValidExtractedMemories([
      {
        type: "goal",
        title: "SBI PO preparation",
        content: "The user is preparing for SBI PO.",
        confidenceScore: 0.3,
        importanceScore: 0.9,
      },
    ]);

    expect(result).toEqual([]);
  });

  it("rejects sensitive information", () => {
    const result = filterValidExtractedMemories([
      {
        type: "personal_context",
        title: "OTP",
        content: "The user's OTP is 123456.",
        confidenceScore: 0.95,
        importanceScore: 0.9,
      },
    ]);

    expect(result).toEqual([]);
  });

  it("does not break when extraction fails", async () => {
    (generateGeminiText as jest.Mock).mockRejectedValueOnce(
      new Error("AI unavailable")
    );

    const result = await extractMemoriesFromConversation({
      userId: "user-a",
      userMessage: "I am preparing for SBI PO.",
    });

    expect(result).toEqual([]);
  });

  it("injects relevant memories into the AI request context", () => {
    const context = formatMemoryContextBlock([makeMemory()]);
    const prompt = buildTherapyResponsePrompt({
      systemPrompt: "You are supportive.",
      message: "I am anxious about exams.",
      analysis: { emotionalState: "anxious" },
      memoryContext: context,
      goals: [],
    });

    expect(prompt).toContain("SYSTEM CONTEXT - USER MEMORIES");
    expect(prompt).toContain("SBI PO");
    expect(prompt).toContain("Treat retrieved memories as factual");
    expect(prompt).toContain("Do not mention internal databases");
  });

  it("does not inject irrelevant memories repeatedly", async () => {
    mockFindResult([
      makeMemory({
        type: "preference",
        title: "Music",
        content: "The user likes quiet jazz music.",
      }),
    ]);

    const memories = await getRelevantMemories(
      "user-a",
      "I have an exam tomorrow"
    );

    expect(memories).toEqual([]);
  });

  it("retrieves multiple memories for full self-knowledge questions", async () => {
    const memorySet = [
      makeMemory({
        _id: "personal-name",
        type: "personal_context",
        title: "Name",
        content: "The user's name is Asha.",
        importanceScore: 0.9,
      }),
      makeMemory({
        _id: "goal-bank",
        type: "goal",
        title: "Banking exam goal",
        content: "The user is preparing for SBI PO banking exams.",
        importanceScore: 0.85,
      }),
      makeMemory({
        _id: "project-hero",
        type: "project",
        title: "HeroTrack",
        content: "The user is building HeroTrack, a project for tracking heroes.",
        importanceScore: 0.8,
      }),
    ];
    mockFindResult(memorySet);

    const memories = await getRelevantMemories(
      "user-a",
      "What do you know about me?"
    );

    expect(memories.map((memory) => memory._id)).toEqual([
      "personal-name",
      "goal-bank",
      "project-hero",
    ]);
  });

  it("understands short education prompts without exact wording", async () => {
    mockFindResult([
      makeMemory({
        _id: "college-memory",
        type: "education",
        title: "B.Tech studies",
        content: "The user is studying computer science in college.",
      }),
      makeMemory({
        _id: "music-memory",
        type: "hobby",
        title: "Music",
        content: "The user enjoys quiet jazz music.",
      }),
    ]);

    const memories = await getRelevantMemories("user-a", "studies?");

    expect(memories.map((memory) => memory._id)).toContain("college-memory");
    expect(memories.map((memory) => memory._id)).not.toContain("music-memory");
  });

  it("maps synonyms and abbreviations to work memories", async () => {
    mockFindResult([
      makeMemory({
        _id: "placement-memory",
        type: "work",
        title: "Placement preparation",
        content: "The user is preparing a resume for campus placements.",
      }),
      makeMemory({
        _id: "hobby-memory",
        type: "hobby",
        title: "Games",
        content: "The user likes puzzle games.",
      }),
    ]);

    const memories = await getRelevantMemories("user-a", "job?");

    expect(memories.map((memory) => memory._id)).toEqual([
      "placement-memory",
    ]);
  });

  it("retrieves project memories from one-word prompts", async () => {
    mockFindResult([
      makeMemory({
        _id: "herotrack-memory",
        type: "project",
        title: "HeroTrack",
        content: "The user is building HeroTrack as a full-stack project.",
      }),
      makeMemory({
        _id: "family-memory",
        type: "relationship",
        title: "Family",
        content: "The user values their family relationships.",
      }),
    ]);

    const memories = await getRelevantMemories("user-a", "project?");

    expect(memories.map((memory) => memory._id)).toEqual([
      "herotrack-memory",
    ]);
  });

  it("retrieves skill memories from incomplete prompts", async () => {
    mockFindResult([
      makeMemory({
        _id: "react-memory",
        type: "skill",
        title: "React and MongoDB",
        content: "The user is learning React, MongoDB, Node.js, and cloud deployment.",
      }),
      makeMemory({
        _id: "exam-memory",
        type: "goal",
        title: "Banking exam",
        content: "The user is preparing for a banking exam.",
      }),
    ]);

    const memories = await getRelevantMemories("user-a", "coding?");

    expect(memories.map((memory) => memory._id)).toEqual(["react-memory"]);
  });

  it("uses recent conversation context for continuation messages", async () => {
    mockFindResult([
      makeMemory({
        _id: "hero-cloud-memory",
        type: "project",
        title: "HeroTrack deployment",
        content: "The user is deploying HeroTrack to the cloud.",
      }),
      makeMemory({
        _id: "banking-memory",
        type: "goal",
        title: "Banking preparation",
        content: "The user is preparing for banking exams.",
      }),
    ]);

    const memories = await getRelevantMemories("user-a", "continue", 5, {
      recentMessages: [
        {
          role: "user",
          content: "Let's discuss HeroTrack deployment on cloud.",
        },
      ],
    });

    expect(memories[0]._id).toBe("hero-cloud-memory");
  });

  it("merges relevant categories for focus questions without pulling unrelated memories", async () => {
    mockFindResult([
      makeMemory({
        _id: "goal-memory",
        type: "goal",
        title: "Banking preparation",
        content: "The user wants to prepare consistently for banking placements.",
      }),
      makeMemory({
        _id: "skill-memory",
        type: "skill",
        title: "Coding skills",
        content: "The user is improving React, MongoDB, and backend coding skills.",
      }),
      makeMemory({
        _id: "project-memory",
        type: "project",
        title: "AI Therapist",
        content: "The user is building an AI Therapist project.",
      }),
      makeMemory({
        _id: "hobby-memory",
        type: "hobby",
        title: "Music",
        content: "The user enjoys quiet jazz music.",
      }),
    ]);

    const memories = await getRelevantMemories(
      "user-a",
      "What should I focus on?"
    );
    const ids = memories.map((memory) => memory._id);

    expect(ids).toEqual(
      expect.arrayContaining(["goal-memory", "skill-memory", "project-memory"])
    );
    expect(ids).not.toContain("hobby-memory");
  });

  it("returns top memories for ambiguous one-word recall prompts", async () => {
    mockFindResult([
      makeMemory({
        _id: "name-memory",
        type: "personal_context",
        title: "Name",
        content: "The user's name is Asha.",
      }),
      makeMemory({
        _id: "goal-memory",
        type: "goal",
        title: "Exam goal",
        content: "The user is preparing for SBI PO.",
      }),
    ]);

    const memories = await getRelevantMemories("user-a", "remember?");

    expect(memories.map((memory) => memory._id)).toEqual([
      "name-memory",
      "goal-memory",
    ]);
  });

  it("searches custom and future categories semantically", async () => {
    mockFindResult([
      makeMemory({
        _id: "cloud-memory",
        type: "future_category",
        title: "Cloud certification",
        content: "The user wants to learn AWS cloud deployment.",
      }),
      makeMemory({
        _id: "family-memory",
        type: "relationship",
        title: "Family",
        content: "The user values family support.",
      }),
    ]);

    const memories = await getRelevantMemories("user-a", "cloud?");

    expect(memories.map((memory) => memory._id)).toEqual(["cloud-memory"]);
  });

  it.each([
    ["career", "work-memory"],
    ["future", "goal-memory"],
    ["placement prep", "work-memory"],
    ["backend project", "project-memory"],
    ["my app", "project-memory"],
    ["bank exam", "goal-memory"],
    ["competitive exams", "goal-memory"],
    ["my software", "project-memory"],
    ["my studies", "education-memory"],
    ["my work", "work-memory"],
    ["my coding journey", "skill-memory"],
  ])(
    "retrieves the right memory for new wording: %s",
    async (query, expectedId) => {
      mockFindResult([
        makeMemory({
          _id: "goal-memory",
          type: "goal",
          title: "Banking exam preparation",
          content: "The user is preparing for banking exams.",
        }),
        makeMemory({
          _id: "education-memory",
          type: "education",
          title: "B.Tech final year",
          content: "The user is in the final year of B.Tech.",
        }),
        makeMemory({
          _id: "work-memory",
          type: "work",
          title: "Placement preparation",
          content: "The user is preparing a resume for campus placements.",
        }),
        makeMemory({
          _id: "project-memory",
          type: "project",
          title: "HeroTrack Pro",
          content: "The user is building HeroTrack Pro as a software application.",
        }),
        makeMemory({
          _id: "skill-memory",
          type: "skill",
          title: "Full-stack skills",
          content: "The user is learning React, MongoDB, Node.js, and cloud deployment.",
        }),
      ]);

      const memories = await getRelevantMemories("user-a", query);

      expect(memories.map((memory) => memory._id)).toContain(expectedId);
    }
  );

  it("clears only the authenticated user's memories", async () => {
    (Memory.deleteMany as jest.Mock).mockResolvedValue({ deletedCount: 2 });

    await clearAllUserMemories("user-a");

    expect(Memory.deleteMany).toHaveBeenCalledWith({ userId: "user-a" });
  });

  it("keeps the existing login and JWT flow working with memory settings present", async () => {
    (User.findOne as jest.Mock).mockResolvedValue({
      _id: "user-a",
      name: "Asha",
      email: "asha@example.com",
      password: "hashed",
      memoryEnabled: false,
    });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const res = mockResponse();

    await login(
      {
        body: { email: "asha@example.com", password: "password" },
        headers: { "user-agent": "jest" },
      } as any,
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.token).toBe("jwt-token");
    expect(res.body.user.memoryEnabled).toBe(false);
  });

  it("keeps the existing chat prompt flow working when no memories are available", () => {
    const prompt = buildTherapyResponsePrompt({
      systemPrompt: "You are an AI therapist assistant.",
      message: "Hello",
      analysis: { emotionalState: "neutral" },
      memoryContext: "",
      goals: [],
    });

    expect(prompt).toContain("You are an AI therapist assistant.");
    expect(prompt).toContain("Message: Hello");
    expect(prompt).not.toContain("SYSTEM CONTEXT - USER MEMORIES");
  });
});
