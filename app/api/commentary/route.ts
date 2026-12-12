import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { CommentaryRequestSchema } from '@/lib/ai/schemas';
import { COMMENTARY_SYSTEM, commentaryFacts, fallbackCommentary } from '@/lib/ai/commentary';
import { FALLBACK, MODEL, getClaude } from '@/lib/ai/client';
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
  const claude = getClaude();

  const textHeaders = (source: string) => ({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Commentary-Source': source,
  });

  if (!claude) return new Response(fallback, { headers: textHeaders('offline') });

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let sent = 0;
      try {
        const stream = claude.beta.messages.stream({
          ...FALLBACK,
          model: MODEL,
          max_tokens: 1024,
          output_config: { effort: 'low' }, // a short call needs speed more than deliberation
          system: COMMENTARY_SYSTEM,
          messages: [{ role: 'user', content: JSON.stringify(commentaryFacts(req)) }],
        });
        stream.on('text', (delta) => {
          sent += delta.length;
          controller.enqueue(encoder.encode(delta));
        });
        const final = await stream.finalMessage();
        // A refusal or empty reply: fall back, unless part of a call already reached the booth
        if (sent === 0) controller.enqueue(encoder.encode(fallback));
        if (final.stop_reason === 'refusal') console.warn('Commentary request declined by the model');
      } catch (err) {
        if (err instanceof Anthropic.APIError) console.warn(`Commentary API error ${err.status}: ${err.message}`);
        else console.warn('Commentary stream failed', err);
        // Nothing streamed yet: send the offline call instead of an empty booth
        if (sent === 0) controller.enqueue(encoder.encode(fallback));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(body, { headers: textHeaders('claude') });
}
