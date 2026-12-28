import app from "./app";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const server = app.listen(port, () => {
  logger.info({ port }, "Server listening");
});

server.on("error", (err) => {
  logger.error({ err, port }, "API server failed to listen");
  process.exitCode = 1;
});

let shutdownStarted = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shutdownStarted) return;
  shutdownStarted = true;
  logger.info({ signal }, "Graceful shutdown started");

  // Give in-flight requests a short drain window. Long-lived SSE connections
  // are closed after the deadline so deploys cannot hang indefinitely.
  const forceTimer = setTimeout(() => {
    logger.warn({ signal }, "Shutdown drain timed out; closing remaining HTTP connections");
    server.closeAllConnections();
  }, 15_000);
  forceTimer.unref();

  server.close((error) => {
    if (error) {
      logger.error({ err: error, signal }, "HTTP server close failed");
      process.exitCode = 1;
    }

    void pool.end().then(() => {
      clearTimeout(forceTimer);
      logger.info({ signal }, "HTTP server and PostgreSQL pool closed");
    }).catch((err) => {
      clearTimeout(forceTimer);
      logger.error({ err, signal }, "PostgreSQL pool shutdown failed");
      process.exitCode = 1;
    });
  });
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
