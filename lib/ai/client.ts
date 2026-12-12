import Anthropic from '@anthropic-ai/sdk';

/** Override with ANTHROPIC_MODEL to trade quality for latency or cost. */
export const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';

/**
 * Server-side fallback: if the model declines a request, the API re-runs it on a
 * fallback model inside the same call instead of returning an empty refusal.
 */
export const FALLBACK: { betas: Anthropic.Beta.AnthropicBeta[]; fallbacks: 'default' } = {
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',
};

/** Returns a client when credentials are configured, otherwise null (the app then uses its offline engines). */
export function getClaude(): Anthropic | null {
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) return null;
  return new Anthropic({ timeout: 20_000, maxRetries: 1 });
}
