import { google } from '@ai-sdk/google';

export function isDirectGoogleAiEnabled(): boolean {
  return Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim());
}

/**
 * Resolves a model for AI SDK `streamText`.
 * Routes directly via `@ai-sdk/google` when `GOOGLE_GENERATIVE_AI_API_KEY` is set;
 * otherwise routes through Vercel AI Gateway using the `provider/model` string.
 */
export function resolveAiModel(modelId: string) {
  if (isDirectGoogleAiEnabled()) {
    const bareId = modelId.startsWith('google/')
      ? modelId.slice('google/'.length)
      : modelId;
    return google(bareId);
  }
  return modelId;
}
