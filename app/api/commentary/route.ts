import { NextRequest, NextResponse } from 'next/server';
import { CommentaryRequestSchema } from '@/lib/ai/schemas';
import { COMMENTARY_SYSTEM, commentaryFacts, fallbackCommentary } from '@/lib/ai/commentary';
import { MODEL, getGemini } from '@/lib/ai/client';
import { clientKey, createRateLimiter } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const limit = createRateLimiter({ capacity: 30, refillPerSecond: 0.5 });

/**
 * Streams play-by-play commentary as plain text chunks.
 * The client renders tokens as they arrive; X-Commentary-Source says who wrote it.
 */
export async function POST(request: NextRequest) {
  const rl = limit(clientKey(request.headers));
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  }

  const parsed = CommentaryRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues.slice(0, 5) }, { status: 400 });
  }
  const req = parsed.data;
  const fallback = fallbackCommentary(req);
  const gemini = getGemini();

  const textHeaders = (source: string) => ({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Commentary-Source': source,
  });

  if (!gemini) return new Response(fallback, { headers: textHeaders('offline') });

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let sent = 0;
      try {
        const stream = await gemini.models.generateContentStream({
          model: MODEL,
          contents: JSON.stringify(commentaryFacts(req)),
          config: {
            systemInstruction: COMMENTARY_SYSTEM,
            temperature: 0.9,
            maxOutputTokens: 200,
            thinkingConfig: { thinkingBudget: 0 }, // a short call needs speed more than deliberation
          },
        });
        for await (const chunk of stream) {
          const delta = chunk.text;
          if (delta) {
            sent += delta.length;
            controller.enqueue(encoder.encode(delta));
          }
        }
      } catch (err) {
        console.warn('Gemini commentary stream failed', err);
      } finally {
        // Nothing streamed (error, safety block, empty reply): send the offline call instead
        if (sent === 0) controller.enqueue(encoder.encode(fallback));
        controller.close();
      }
    },
  });

  return new Response(body, { headers: textHeaders('gemini') });
}
