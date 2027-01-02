import assert from "node:assert/strict";
import { test } from "node:test";
import express, { type Request, type RequestHandler } from "express";
import type { AddressInfo } from "node:net";
import {
  AIProviderError,
  inspirationContentSchema,
  parseAIResponse,
  type TrendProvider,
} from "@workspace/trend-engine";
import { aiLimiter, aiLimiters, createAiDailyLimiter, parseAiDailyLimit } from "../src/middlewares/rateLimit.js";
import { createTrendsRouter } from "../src/routes/trends.js";
import type { TrendDashboard } from "@workspace/trend-engine";

const authenticate: RequestHandler = (req, _res, next) => {
  (req as Request & { clerkUserId?: string }).clerkUserId = "ai-test-user";
  next();
};

const emptyDashboard: TrendDashboard = {
  topics: [],
  hashtags: [],
  categories: [],
  provider: "youtube",
  source: "youtube",
  fetchedAt: null,
  isStatic: false,
  metricsQuality: "measured",
  dataKind: "popular_content",
};

const provider: TrendProvider = {
  name: "youtube",
  async getDashboard() { return emptyDashboard; },
  async getKeywordTrends() { return []; },
};

test("AI response parsing rejects malformed payloads and strips unknown fields", () => {
  assert.throws(
    () => parseAIResponse(inspirationContentSchema, { relatedIdeas: "not-an-array" }),
    (error: unknown) =>
      error instanceof AIProviderError && error.category === "malformed_output",
  );
  const parsed = parseAIResponse(inspirationContentSchema, {
    relatedIdeas: ["A distinct creator angle", "A second angle", "A third angle"],
    alternativeHooks: ["A clear opening", "A surprising opening", "A question opening"],
    titleSuggestions: ["A specific title", "A second title", "A third title"],
    audienceQuestions: ["What would you try?", "Who is this for?", "What changes?"],
    internalPrompt: "must not escape",
  });
  assert.equal("internalPrompt" in parsed, false);
});

test("the daily AI cap is per account and stops requests before the provider", async () => {
  let providerCalls = 0;
  const authenticateAs: RequestHandler = (req, _res, next) => {
    Object.assign(req, { __devUserId: req.header("x-test-user") });
    next();
  };
  const server = await start(createTrendsRouter({
    authenticate: authenticateAs,
    aiRateLimit: [createAiDailyLimiter(2)],
    createProvider: () => provider,
    generateInspiration: async () => {
      providerCalls += 1;
      throw new AIProviderError("provider_failure", false);
    },
  }));
  const ask = (user: string) => fetch(`${server.url}/inspire`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-test-user": user },
    body: JSON.stringify({ title: "An idea" }),
  });
  try {
    assert.equal((await ask("a")).status, 502);
    assert.equal((await ask("a")).status, 502);
    const blocked = await ask("a");
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json() as { code: string }).code, "AI_DAILY_LIMIT_REACHED");
    assert.equal(providerCalls, 2);
    assert.equal((await ask("b")).status, 502);
  } finally {
    await server.close();
  }
});

test("AI routes use the per-minute limit, then a daily cap with a safe default", () => {
  assert.equal(aiLimiters.length, 2);
  assert.equal(aiLimiters[0], aiLimiter);
  assert.equal(parseAiDailyLimit("50"), 50);
  for (const value of [undefined, "", "0", "-1", "abc", "1.5", "1e9"]) {
    assert.equal(parseAiDailyLimit(value), 30, String(value));
  }
});

async function start(router: express.Router) {
  const app = express();
  app.use(express.json());
  app.use((req: Request & { log?: { error: () => void; warn: () => void } }, _res, next) => {
    req.log = { error: () => undefined, warn: () => undefined };
    next();
  });
  app.use("/api/trends", router);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/api/trends`,
    close: () => new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    ),
  };
}

test("AI quota failures are exposed as a distinct, safe API error", async () => {
  const server = await start(createTrendsRouter({
    authenticate,
    aiRateLimit: (_req, _res, next) => next(),
    createProvider: () => provider,
    generateInspiration: async () => {
      throw new AIProviderError("quota_exhausted", false, 429);
    },
  }));

  try {
    const response = await fetch(`${server.url}/inspire`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "A valid idea" }),
    });
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), {
      error: "AI inspiration quota is exhausted",
      code: "AI_QUOTA_EXHAUSTED",
    });
  } finally {
    await server.close();
  }
});

test("malformed trend inputs are rejected before invoking the AI provider", async () => {
  let called = false;
  const server = await start(createTrendsRouter({
    authenticate,
    aiRateLimit: (_req, _res, next) => next(),
    analyzeTrendContent: async () => {
      called = true;
      throw new Error("must not run for invalid input");
    },
  }));

  try {
    const response = await fetch(`${server.url}/detail`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Video", platform: "youtube", views: "not-a-number" }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { code: string }).code, "INVALID_INPUT");
    assert.equal(called, false);
  } finally {
    await server.close();
  }
});

test("paid AI routes enforce the shared per-user request limit", async () => {
  const server = await start(createTrendsRouter({
    authenticate,
    aiRateLimit: aiLimiter,
    analyzeTrendContent: async () => ({
      openingHook: "A cautious inference",
      structure: ["Step one", "Step two", "Step three"],
      whyItMayWork: ["Reason one", "Reason two"],
      adaptationAngle: "Adapt with care",
      evidenceNote: "Inference based on one video's title and description.",
    }),
  }));

  try {
    const sendRequest = () => fetch(`${server.url}/detail`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Video", platform: "youtube" }),
    });
    const responses = [];
    for (let index = 0; index < 6; index += 1) {
      responses.push(await sendRequest());
    }
    assert.deepEqual(responses.slice(0, 5).map((response) => response.status), [200, 200, 200, 200, 200]);
    assert.equal(responses[5].status, 429);
    assert.equal((await responses[5].json() as { code: string }).code, "AI_RATE_LIMITED");
  } finally {
    await server.close();
  }
});

const inspiration = {
  canonicalQuery: "House hunting",
  relatedIdeas: [],
  alternativeHooks: [],
  titleSuggestions: [],
  audienceQuestions: [],
  source: "openai" as const,
};

function post(url: string, title: string) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

test("repeated and concurrent inspiration requests reuse one YouTube keyword search", async () => {
  const searches: string[][] = [];
  const server = await start(createTrendsRouter({
    authenticate,
    aiRateLimit: (_req, _res, next) => next(),
    createProvider: () => ({
      ...provider,
      async getKeywordTrends(keywords) {
        searches.push(keywords);
        return [];
      },
    }),
    generateInspiration: async () => inspiration,
  }));
  try {
    const responses = await Promise.all([
      post(`${server.url}/inspire`, "House hunting"),
      post(`${server.url}/inspire`, "house  hunting"),
    ]);
    responses.push(await post(`${server.url}/inspire`, "HOUSE HUNTING"));
    assert.deepEqual(responses.map((response) => response.status), [200, 200, 200]);
    assert.equal(searches.length, 1);
    await post(`${server.url}/inspire`, "Something else");
    assert.equal(searches.length, 2);
  } finally {
    await server.close();
  }
});

test("a failed keyword search is not cached and does not block inspiration", async () => {
  let attempts = 0;
  const server = await start(createTrendsRouter({
    authenticate,
    aiRateLimit: (_req, _res, next) => next(),
    createProvider: () => ({
      ...provider,
      async getKeywordTrends() {
        attempts += 1;
        if (attempts === 1) throw new Error("YouTube provider timed out");
        return [];
      },
    }),
    generateInspiration: async () => inspiration,
  }));
  try {
    const first = await (await post(`${server.url}/inspire`, "House hunting")).json() as { trendContextAvailable: boolean };
    const second = await (await post(`${server.url}/inspire`, "House hunting")).json() as { trendContextAvailable: boolean };
    assert.deepEqual([first.trendContextAvailable, second.trendContextAvailable], [false, true]);
  } finally {
    await server.close();
  }
});

test("analysis shares the dashboard cache instead of calling the provider every time", async () => {
  let dashboardCalls = 0;
  const server = await start(createTrendsRouter({
    authenticate,
    aiRateLimit: (_req, _res, next) => next(),
    createProvider: () => ({
      ...provider,
      async getDashboard() {
        dashboardCalls += 1;
        return emptyDashboard;
      },
    }),
    analyzeIdeaForCreator: (async () => ({ audienceFit: "fit", recommendedHook: "hook" })) as never,
  }));
  try {
    assert.equal((await fetch(`${server.url}/dashboard`)).status, 200);
    assert.equal((await post(`${server.url}/analyze`, "House hunting")).status, 200);
    assert.equal((await post(`${server.url}/analyze`, "Another idea")).status, 200);
    assert.equal(dashboardCalls, 1);
  } finally {
    await server.close();
  }
});
