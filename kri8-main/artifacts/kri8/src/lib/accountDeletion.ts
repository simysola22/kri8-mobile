/** Must match the value the API requires. */
export const DELETE_CONFIRMATION = "DELETE";

interface ApiFailure {
  status?: unknown;
  data?: { code?: unknown; error?: unknown } | null;
}

/** An earlier attempt finished but its response was lost, so this is a success. */
export function isAccountAlreadyDeleted(error: unknown): boolean {
  const failure = error as ApiFailure | null;
  return failure?.status === 401 && failure.data?.code === "ACCOUNT_DELETED";
}

export function accountDeletionErrorMessage(error: unknown): string {
  const message = (error as ApiFailure | null)?.data?.error;
  return typeof message === "string" && message
    ? message
    : "Could not reach Kri8. Check your connection and try again.";
}
