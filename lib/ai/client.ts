import { GoogleGenAI } from '@google/genai';

/** Override with GEMINI_MODEL to trade quality for latency or cost. */
export const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

/** Returns a client when GEMINI_API_KEY is set, otherwise null (the app then uses its offline engines). */
export function getGemini(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return apiKey ? new GoogleGenAI({ apiKey }) : null;
}
