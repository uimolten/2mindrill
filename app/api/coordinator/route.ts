import { NextRequest, NextResponse } from 'next/server';
import { Content, FunctionDeclaration, Type } from '@google/genai';
import { z } from 'zod';
import { CoordinatorRequestSchema } from '@/lib/ai/schemas';
import { MODEL, getGemini } from '@/lib/ai/client';
import { COORDINATOR_SYSTEM, CoordinatorAdvice, describeSituation, simulationAdvice, summarizeEvaluation, toEngine } from '@/lib/ai/coordinator';
import { CALL_IDS, CallId, Evaluation, evaluateCalls } from '@/lib/simulation';
import { clientKey, createRateLimiter } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const limit = createRateLimiter({ capacity: 10, refillPerSecond: 0.2 });
const MAX_TURNS = 6;
/** Simulated drives one request may run across all tool calls (each call also runs a baseline estimate). */
const SIM_BUDGET = 20_000;
/** Reserved for the simulator-only fallback: 9 calls + baseline at 600 drives each. */
const FALLBACK_TRIALS = 600;

const CallEnum = z.enum(CALL_IDS as [CallId, ...CallId[]]);
// Model output is untrusted too: every function call's args are validated before running
const SimulateArgs = z.object({ calls: z.array(CallEnum).min(1).max(9), trials: z.number().int().min(200).max(4000).optional() });
const SubmitArgs = z.object({ call: CallEnum, headline: z.string().max(90), reasoning: z.string().max(400) });

const TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_situation',
    description: 'Current scoreboard, down and distance, clock, the drafted roster, the opposing defense, and per-play matchup odds.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'simulate_plays',
    description:
      'Monte Carlo simulation with the game engine. For each call, forces that play now and simulates the rest of the drive many times. Returns win probability with a 95% interval and the average yards on this play.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        calls: { type: Type.ARRAY, items: { type: Type.STRING, enum: CALL_IDS }, description: `Play ids to compare: ${CALL_IDS.join(', ')}` },
        trials: { type: Type.INTEGER, description: 'Drives per call, 200-4000 (default 2000).' },
      },
      required: ['calls'],
    },
  },
  {
    name: 'submit_recommendation',
    description: 'Deliver the final play call to the head coach. Call exactly once, after simulating.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        call: { type: Type.STRING, enum: CALL_IDS },
        headline: { type: Type.STRING, description: 'Play name and win probability, e.g. "Comebacks: 38% to win"' },
        reasoning: { type: Type.STRING, description: 'Two or three plain sentences.' },
      },
      required: ['call', 'headline', 'reasoning'],
    },
  },
];

/**
 * "Ask the OC": a function-calling agent loop over tools that wrap the game's own simulator.
 * Gemini reads the situation, runs simulations, and submits a structured pick.
 * Without a key (or on any failure) the route answers from the simulator alone.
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

  const gemini = getGemini();
  if (!gemini) return NextResponse.json(simulationAdvice(state, draft));

  const trace: CoordinatorAdvice['trace'] = [];
  let lastEvaluation: Evaluation | undefined;
  let pick: z.infer<typeof SubmitArgs> | undefined;
  let budget = SIM_BUDGET;
  const simulated = new Set<CallId>();

  const runTool = (name: string, args: unknown): Record<string, unknown> => {
    if (name === 'get_situation') {
      trace.push({ tool: 'get_situation', detail: 'scoreboard and matchups' });
      return describeSituation(state, draft);
    }
    if (name === 'simulate_plays') {
      const a = SimulateArgs.safeParse(args);
      if (!a.success) return { error: `Invalid arguments: calls must be play ids (${CALL_IDS.join(', ')}); trials 200-4000.` };
      const cost = a.data.calls.length + 1; // per trial: each call plus the baseline estimate
      const trials = Math.min(a.data.trials ?? 2000, Math.floor(budget / cost));
      if (trials < 200) return { error: 'Simulation budget for this question is used up. Submit a recommendation from the results you have.' };
      budget -= trials * cost;
      a.data.calls.forEach((c) => simulated.add(c));
      lastEvaluation = evaluateCalls(state, draft, { calls: a.data.calls, trials });
      trace.push({ tool: 'simulate_plays', detail: `${a.data.calls.length} call${a.data.calls.length > 1 ? 's' : ''} x ${trials.toLocaleString()} drives` });
      return summarizeEvaluation(lastEvaluation);
    }
    if (name === 'submit_recommendation') {
      const a = SubmitArgs.safeParse(args);
      if (!a.success) return { error: 'Invalid arguments: call, headline (max 90 chars) and reasoning (max 400 chars) are required.' };
      // The pick must rest on the simulator, not on instinct
      if (!simulated.has(a.data.call)) return { error: `Run simulate_plays including ${a.data.call} before recommending it.` };
      pick = a.data;
      trace.push({ tool: 'submit_recommendation', detail: a.data.call });
      return { status: 'Delivered to the head coach.' };
    }
    return { error: `Unknown tool ${name}` };
  };

  try {
    const contents: Content[] = [{ role: 'user', parts: [{ text: 'Coach here. What do we run on this snap?' }] }];
    for (let turn = 0; turn < MAX_TURNS && !pick; turn++) {
      const res = await gemini.models.generateContent({
        model: MODEL,
        contents,
        config: { systemInstruction: COORDINATOR_SYSTEM, tools: [{ functionDeclarations: TOOLS }] },
      });
      const calls = res.functionCalls ?? [];
      const modelTurn = res.candidates?.[0]?.content;
      if (!calls.length || !modelTurn) break; // answered in text without submitting
      contents.push(modelTurn);
      contents.push({
        role: 'user',
        parts: calls.map((c) => ({ functionResponse: { id: c.id, name: c.name, response: runTool(c.name ?? '', c.args) } })),
      });
    }
  } catch (err) {
    console.warn('Gemini coordinator loop failed', err);
  }

  if (!pick) {
    // The model didn't finish (error, safety block, or no submission): answer from the simulator
    const advice = simulationAdvice(state, draft, FALLBACK_TRIALS); // separate, bounded reserve
    return NextResponse.json({ ...advice, trace: [...trace, ...advice.trace] });
  }
  const advice: CoordinatorAdvice = { source: 'gemini', ...pick, trace, evaluation: lastEvaluation };
  return NextResponse.json(advice);
}
