/** Rules for which failed writes are saved on the device and replayed later. */

/** The session could not provide a token, e.g. it expired while offline. */
export function createTokenUnavailableError(path: string): Error {
  return Object.assign(new Error(`Authentication required: ${path}`), {
    status: 401,
    tokenUnavailable: true,
  });
}

function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (!(error instanceof Error)) return false;
  return /network request failed|failed to fetch|network error|timeout/i.test(error.message);
}

/**
 * Transport failures, transient server failures and a missing local token are
 * replayed later. Responses in which the server rejected the request are not.
 */
export function shouldQueueError(error: unknown): boolean {
  if (isNetworkError(error)) return true;
  if (!(error instanceof Error)) return false;
  const { status, tokenUnavailable } = error as Error & { status?: unknown; tokenUnavailable?: unknown };
  if (tokenUnavailable === true) return true;
  return typeof status === 'number' && (status === 408 || status === 425 || status === 429 || status >= 500);
}
