import type { ErrorRequestHandler } from "express";
import { logger } from "../lib/logger";

const CLIENT_ERROR_MESSAGES: Record<number, string> = {
  400: "Invalid request body",
  403: "Request not allowed",
  404: "Not found",
  413: "Request body is too large",
  415: "Unsupported request format",
};

/**
 * Final error handler. Without it Express answers malformed JSON and other
 * unhandled errors with an HTML page (including a stack trace outside
 * production), which API clients cannot parse.
 */
export const apiErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const rawStatus: unknown = err?.status ?? err?.statusCode;
  const status = typeof rawStatus === "number" && rawStatus >= 400 && rawStatus < 500 ? rawStatus : 500;
  if (status === 500) (req.log ?? logger).error({ err }, "Unhandled request error");
  res.status(status).json({
    error: status === 500 ? "Internal server error" : CLIENT_ERROR_MESSAGES[status] ?? "Invalid request",
  });
};
