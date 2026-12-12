import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { CoordinatorRequestSchema } from '@/lib/ai/schemas';
import { FALLBACK, MODEL, getClaude } from '@/lib/ai/client';
import {
  COORDINATOR_SYSTEM,
  CoordinatorAdvice,
  describeSituation,
  simulationAdvice,
  summarizeEvaluation,
  toEngine,
} from '@/lib/ai/coordinator';
import { CALL_IDS, CallId, Evaluation, evaluateCalls } from '@/lib/simulation';
import { clientKey, createRateLimiter } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const limit = createRateLimiter({ capacity: 10, refillPerSecond: 0.2 });
const CallEnum = z.enum(CALL_IDS as [CallId, ...CallId[]]);

/**
 * "Ask the OC": an agent loop over tools that wrap the game's own simulator.
 * Claude reads the situation, runs simulations, and submits a structured pick.
 * Without credentials (or on any failure) the route answers from the simulator alone.
 */
export async function POST(request: NextRequest) {
  const rl = limit(clientKey(request.headers));
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  }

  const parsed = CoordinatorRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues.slice(0, 5) }, { status: 400 });
  }
  const { state, draft } = toEngine(parsed.data);
  if (state.gameStatus !== 'IN_PROGRESS') {
    return NextResponse.json({ error: 'The game is over' }, { status: 409 });
  }

  const claude = getClaude();
  if (!claude) return NextResponse.json(simulationAdvice(state, draft));

  const trace: CoordinatorAdvice['trace'] = [];
  let lastEvaluation: Evaluation | undefined;
  let pick: { call: CallId; headline: string; reasoning: string } | undefined;

  const getSituation = betaZodTool({
    name: 'get_situation',
    description: 'Current scoreboard, down and distance, clock, the drafted roster, the opposing defense, and per-play matchup odds.',
    inputSchema: z.object({}),
    run: async () => {
      trace.push({ tool: 'get_situation', detail: 'scoreboard and matchups' });
      return JSON.stringify(describeSituation(state, draft));
    },
  });

  const simulatePlays = betaZodTool({
    name: 'simulate_plays',
    description:
      'Monte Carlo simulation with the game engine. For each call, forces that play now and simulates the rest of the drive many times. Returns win probability with a 95% interval and the average yards on this play.',
    inputSchema: z.object({
      calls: z.array(CallEnum).min(1).max(4).describe('Plays to compare: RUN, WR1, WR2, TE'),
      trials: z.number().int().min(200).max(4000).optional().describe('Drives per call (default 2000). More is tighter but slower.'),
    }),
    run: async ({ calls, trials = 2000 }) => {
      const ev = evaluateCalls(state, draft, { calls, trials });
      lastEvaluation = ev;
      trace.push({ tool: 'simulate_plays', detail: `${calls.length} call${calls.length > 1 ? 's' : ''} x ${trials.toLocaleString()} drives` });
      return JSON.stringify(summarizeEvaluation(ev));
    },
  });

  const submit = betaZodTool({
    name: 'submit_recommendation',
    description: 'Deliver the final play call to the head coach. Call exactly once, after simulating.',
    inputSchema: z.object({
      call: CallEnum,
      headline: z.string().max(90).describe('Play name and win probability, e.g. "Seam to the TE: 38% to win"'),
      reasoning: z.string().max(400).describe('Two or three plain sentences.'),
    }),
    run: async (input) => {
      pick = input;
      trace.push({ tool: 'submit_recommendation', detail: input.call });
      return 'Delivered to the head coach.';
    },
  });

  try {
    const runner = claude.beta.messages.toolRunner({
      ...FALLBACK,
      model: MODEL,
      max_tokens: 16000,
      max_iterations: 6,
      output_config: { effort: 'medium' },
      system: COORDINATOR_SYSTEM,
      tools: [getSituation, simulatePlays, submit],
      messages: [{ role: 'user', content: 'Coach here. What do we run on this snap?' }],
    });

    for await (const message of runner) {
      if (message.stop_reason === 'refusal') break;
      if (pick) break; // the answer is in; skip the model's closing turn
    }
  } catch (err) {
    if (err instanceof Anthropic.APIError) console.warn(`Coordinator API error ${err.status}: ${err.message}`);
    else console.warn('Coordinator loop failed', err);
  }

  if (!pick) {
    // The model didn't finish (error, refusal, or no submission): answer from the simulator
    const advice = simulationAdvice(state, draft);
    return NextResponse.json({ ...advice, trace: [...trace, ...advice.trace] });
  }

  const advice: CoordinatorAdvice = { source: 'claude', ...pick, trace, evaluation: lastEvaluation };
  return NextResponse.json(advice);
}
