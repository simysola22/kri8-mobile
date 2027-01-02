import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { getAuth } from "@clerk/express";

const windowMs = 15 * 60 * 1000; // 15 minutes

// TODO(production-scale): express-rate-limit uses its in-process MemoryStore here.
// Keep the API at one instance until a shared Redis-compatible store is configured
// and verified; otherwise counters reset on restart and differ between replicas.

/** Prefer per-account limits so shared Wi-Fi users do not throttle each other. */
function accountOrIpKey(req: any): string {
  const devUserId = req.__devUserId as string | undefined;
  if (devUserId) return 'user:' + devUserId;
  try {
    const userId = getAuth(req)?.userId;
    if (userId) return 'user:' + userId;
  } catch {
    // Unauthenticated/public requests fall back to the client IP.
  }
  return 'ip:' + ipKeyGenerator(req.ip ?? '127.0.0.1');
}

/** Global catch-all: 1,200 req / 15 min per account (IP fallback) */
export const globalLimiter = rateLimit({
  windowMs,
  max: 1200,
  keyGenerator: accountOrIpKey,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many requests, please try again later." },
});

/** Writes (POST/PATCH/DELETE): 60 req / 15 min per account (IP fallback) */
export const writeLimiter = rateLimit({
  windowMs,
  max: 60,
  keyGenerator: accountOrIpKey,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Write rate limit exceeded, please slow down." },
  skip: (req) => req.method === "GET" || req.method === "HEAD",
});

/** Search: 120 req / 15 min per account (still needs to feel snappy) */
export const searchLimiter = rateLimit({
  windowMs,
  max: 120,
  keyGenerator: accountOrIpKey,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Search rate limit exceeded." },
});

/** SSE / streaming: 10 new connections per account (IP fallback) per minute. */
export const sseLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute window
  max: 10,
  keyGenerator: accountOrIpKey,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many streaming connections." },
});

/** Per-account limit for routes that invoke paid AI APIs. */
export const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "AI request limit exceeded. Please try again later.", code: "AI_RATE_LIMITED" },
  keyGenerator: accountOrIpKey,
});

const DEFAULT_AI_DAILY_LIMIT = 30;

/** Read AI_DAILY_LIMIT, ignoring anything that is not a positive whole number. */
export function parseAiDailyLimit(value: string | undefined): number {
  const trimmed = value?.trim() ?? "";
  return /^[1-9]\d{0,5}$/.test(trimmed) ? Number(trimmed) : DEFAULT_AI_DAILY_LIMIT;
}

/**
 * Per-account cap on paid AI requests. The 24 hours start at the first request.
 * Failed requests count too, because the provider may still charge for them.
 */
export function createAiDailyLimiter(limit: number) {
  return rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    max: limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      error: `You have used all ${limit} AI requests for today. Please try again tomorrow.`,
      code: "AI_DAILY_LIMIT_REACHED",
    },
    keyGenerator: accountOrIpKey,
  });
}

/** The per-minute limit runs first so requests it rejects do not use up the day. */
export const aiLimiters = [aiLimiter, createAiDailyLimiter(parseAiDailyLimit(process.env.AI_DAILY_LIMIT))];
