import path from "path";
import express, { type Express } from "express";
import cors, { type CorsOptions } from "cors";
import pinoHttp from "pino-http";
import { clerkMiddleware } from "@clerk/express";
import {
  CLERK_PROXY_PATH,
  clerkProxyMiddleware,
} from "./middlewares/clerkProxyMiddleware";
import { globalLimiter, writeLimiter } from "./middlewares/rateLimit";
import { isDevMode, devAuthMiddleware } from "./middlewares/devAuthMiddleware";
import { apiErrorHandler } from "./middlewares/errorHandler";
import router from "./routes";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";

// Fail closed: in any non-development environment, Clerk keys are mandatory.
// Missing keys in production would enable the dev-auth bypass for all users.
if (process.env.NODE_ENV !== "development") {
  if (!process.env.CLERK_SECRET_KEY || !process.env.CLERK_PUBLISHABLE_KEY) {
    logger.error(
      "CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY must be set in non-development environments. Refusing to start.",
    );
    process.exit(1);
  }
}

/**
 * Build a CORS origin matcher that allows:
 *  - localhost on any port (development only)
 *  - Exact origins in ALLOWED_ORIGIN env var (comma-separated;
 *    use this for production custom domains, e.g. https://kri8.space)
 */
function buildCorsOrigin(): CorsOptions["origin"] {
  const defaultPatterns: RegExp[] = process.env.NODE_ENV === "development"
    ? [/^https?:\/\/localhost(:\d+)?$/]
    : [];

  const explicit: string[] = process.env.ALLOWED_ORIGIN
    ? process.env.ALLOWED_ORIGIN.split(",")
        .map((o) => o.trim())
        .filter(Boolean)
    : [];

  return (origin, callback) => {
    // No Origin header = server-to-server, curl, same-origin — always allow
    if (!origin) return callback(null, true);
    if (explicit.includes(origin)) return callback(null, true);
    if (defaultPatterns.some((re) => re.test(origin))) return callback(null, true);
    logger.warn({ origin }, "CORS: rejected origin");
    callback(Object.assign(new Error(`CORS: origin "${origin}" is not allowed`), { status: 403 }));
  };
}

const app: Express = express();

// pg emits idle-client errors on the pool. Handle them explicitly so a
// transient network/database failure is logged rather than becoming an
// unhandled EventEmitter error that terminates the API process.
pool.on("error", (err) => {
  logger.error({ err }, "Unexpected PostgreSQL idle-client error");
});
app.disable("x-powered-by");

// Trust the reverse proxy (Render or another load balancer) so
// rate-limiting and IP detection work correctly behind X-Forwarded-For headers.
app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (process.env.NODE_ENV !== "development") {
    res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  }
  next();
});

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

// CORS must run before the Clerk proxy so cross-origin frontend auth requests
// receive the same exact-origin policy and response headers as other API calls.
app.use(cors({
  credentials: true,
  origin: buildCorsOrigin(),
  // Cursor headers are read by browser clients hosted on a separate origin.
  exposedHeaders: ["X-Next-Cursor"],
}));

// Keep the proxy before express.json(), but do not let it bypass API rate limits.
// Clerk proxy requests are not authenticated by Clerk middleware yet, so the
// shared limiter safely falls back to the trusted client IP.
app.use(CLERK_PROXY_PATH, globalLimiter, clerkProxyMiddleware());

// EventSource (SSE) cannot send custom headers.  In cross-origin deployments
// (e.g. Vercel frontend → Render backend) the browser session cookie won't
// reach the API domain either.  Promote the ?token= query param to an
// Authorization: Bearer header so Clerk middleware can validate it normally.
// This runs before clerkMiddleware so the header is present when Clerk parses it.
app.use("/api/social/messages", (req, _res, next) => {
  // EventSource cannot set Authorization headers. Accept a bearer token only
  // on the GET stream endpoint, never on message writes.
  if (req.method !== "GET" || !req.path.endsWith("/stream")) {
    next();
    return;
  }
  const token = req.query.token;
  if (typeof token === "string" && token.length <= 4096 && !req.headers.authorization) {
    req.headers.authorization = `Bearer ${token}`;
  }
  next();
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

if (!isDevMode) {
  app.use(
    clerkMiddleware({
      publishableKey: process.env.CLERK_PUBLISHABLE_KEY,
      secretKey: process.env.CLERK_SECRET_KEY,
    }),
  );
} else {
  logger.warn(
    "⚠️  Dev mode: Clerk keys missing — authentication is disabled",
  );
}

app.use(devAuthMiddleware);

app.use("/api", globalLimiter);
app.use("/api", writeLimiter);
app.use("/api", router);
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" });
});

const clientDist = path.resolve(__dirname, "../../kri8/dist/public");
app.use(express.static(clientDist));
app.use((_req, res) => {
  res.sendFile(path.join(clientDist, "index.html"));
});
// Must stay last: Express only passes errors to handlers registered after them.
app.use(apiErrorHandler);

export default app;
