/**
 * Owns the lifecycle of AI suggestion requests, independent of React.
 *
 * Every request spends paid OpenAI tokens and YouTube search quota, so the only
 * way to start one is `request()`, which must be called from an explicit user
 * action. Editing the idea goes through `contextChanged()`, which never makes a
 * network call.
 */
export interface SuggestionContext {
  title?: string;
  insight?: string;
  notes?: string;
}

export interface SuggestionState<T> {
  suggestions: T;
  isLoading: boolean;
  isError: boolean;
  /** The last request succeeded but had nothing to suggest. */
  isEmpty: boolean;
}

interface SuggestionControllerOptions<C extends SuggestionContext, T extends object> {
  fetchSuggestions: (context: C) => Promise<T>;
  onStateChange: (state: SuggestionState<T>) => void;
  onReceived?: () => void;
}

/** Whether there is enough content for a useful (and therefore billable) request. */
export function hasEnoughContext(context: SuggestionContext): boolean {
  return (context.title?.trim().length ?? 0) > 3 || (context.insight?.trim().length ?? 0) > 10;
}

function contextKey(context: SuggestionContext): string {
  return JSON.stringify([context.title, context.insight, context.notes].map((part) => part?.trim() ?? ''));
}

export function createSuggestionController<C extends SuggestionContext, T extends object>(
  options: SuggestionControllerOptions<C, T>,
) {
  const idle = (): SuggestionState<T> => ({
    suggestions: {} as T,
    isLoading: false,
    isError: false,
    isEmpty: false,
  });
  let state = idle();
  let generation = 0;
  let lastResult: { key: string; suggestions: T } | null = null;

  const setState = (next: SuggestionState<T>) => {
    state = next;
    options.onStateChange(next);
  };

  const reset = () => {
    generation += 1;
    const isIdle =
      !state.isLoading && !state.isError && !state.isEmpty && Object.keys(state.suggestions).length === 0;
    if (!isIdle) setState(idle());
  };

  return {
    /** Start a request. Ignored while one is running or without enough content. */
    async request(context: C): Promise<void> {
      if (state.isLoading || !hasEnoughContext(context)) return;
      const key = contextKey(context);
      if (lastResult?.key === key) {
        // Identical content: show the answer already paid for.
        setState({ ...idle(), suggestions: lastResult.suggestions });
        return;
      }

      const requestGeneration = ++generation;
      setState({ ...idle(), isLoading: true });
      try {
        const suggestions = await options.fetchSuggestions(context);
        if (requestGeneration !== generation) return;
        const isEmpty = Object.keys(suggestions).length === 0;
        if (!isEmpty) lastResult = { key, suggestions };
        setState({ ...idle(), suggestions, isEmpty });
        if (!isEmpty) options.onReceived?.();
      } catch {
        // Suggestions are optional and must never block writing an idea.
        if (requestGeneration === generation) setState({ ...idle(), isError: true });
      }
    },

    /** Content was edited. Clears suggestions once the idea is emptied. */
    contextChanged(context: C): void {
      if (!hasEnoughContext(context)) reset();
    },

    dismiss: reset,

    /** Ignore any response that arrives after unmount. */
    dispose(): void {
      generation += 1;
      state = idle();
    },
  };
}
