/**
 * useAIAssistant
 *
 * Contextual AI suggestions for the idea being captured.
 * Requests are paid, so they only run when the user asks via
 * `triggerSuggestions`. Typing never calls the API.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '@clerk/expo';
import * as AIAssistantService from '@/services/AIAssistantService';
import { analytics } from '@/services/analytics/AnalyticsService';
import {
  createSuggestionController,
  hasEnoughContext,
  type SuggestionState,
} from '@/lib/suggestionController';

export interface UseAIAssistantResult extends SuggestionState<AIAssistantService.AISuggestions> {
  /** True when there is enough content to ask for suggestions. */
  canRequest: boolean;
  /** Accept a suggestion field — tracks analytics. */
  acceptSuggestion: (field: keyof AIAssistantService.AISuggestions) => void;
  /** Dismiss all suggestions. */
  dismissSuggestions: () => void;
  /** Request suggestions. Call only from an explicit user action. */
  triggerSuggestions: () => void;
}

export function useAIAssistant(
  context: AIAssistantService.AssistantContext,
): UseAIAssistantResult {
  const { getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  const contextRef = useRef(context);
  const [state, setState] = useState<SuggestionState<AIAssistantService.AISuggestions>>({
    suggestions: {},
    isLoading: false,
    isError: false,
    isEmpty: false,
  });
  const [controller] = useState(() =>
    createSuggestionController<AIAssistantService.AssistantContext, AIAssistantService.AISuggestions>({
      fetchSuggestions: async (requestContext) => {
        const token = await getTokenRef.current();
        if (!token) throw new Error('Authentication required');
        return AIAssistantService.getAISuggestions(token, requestContext);
      },
      onStateChange: setState,
      onReceived: () => analytics.track('ai_inspiration_requested'),
    }),
  );

  // Keep refs current without triggering re-runs
  useEffect(() => {
    getTokenRef.current = getToken;
    contextRef.current = context;
  });

  const { title, insight } = context;
  useEffect(() => {
    controller.contextChanged({ title, insight });
  }, [controller, title, insight]);

  useEffect(() => () => controller.dispose(), [controller]);

  const acceptSuggestion = useCallback((field: keyof AIAssistantService.AISuggestions) => {
    analytics.track('ai_suggestion_accepted', { field: String(field) });
  }, []);

  const dismissSuggestions = useCallback(() => {
    controller.dismiss();
    analytics.track('ai_suggestion_dismissed');
  }, [controller]);

  const triggerSuggestions = useCallback(() => {
    void controller.request(contextRef.current);
  }, [controller]);

  return {
    ...state,
    canRequest: hasEnoughContext(context),
    acceptSuggestion,
    dismissSuggestions,
    triggerSuggestions,
  };
}
