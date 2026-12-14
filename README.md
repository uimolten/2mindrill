# 2:00 Drill

![CI](https://github.com/uimolten/2mindrill/actions/workflows/ci.yml/badge.svg)

Down 17–21, two minutes left, ball on your own 25. Draft five real player-seasons, then call plays against one of the great NFL defenses of the last 25 years and try to score before the clock runs out.

It looks and plays like a football video game: a three.js stadium seen from behind the offense, 22 modeled players in the uniforms their teams wore that season, a camera that follows the ball, a live scorebug, play cards with drawn routes, and a booth calling the action. Underneath, every snap is a seeded probability model, and the game uses that model to show your live win probability and to power an AI offensive coordinator you can ask for advice.

## How it plays

1. **Draft.** Open a pack for each slot (QB, RB, WR1, WR2, TE) and pick one of three real seasons from 2000–2023. Cards are rated 55–99 by percentile within position.
2. **Drive.** Pick from four plays: an inside zone run, or a post, deep out or seam to one of your receivers. Each card shows the odds and your win probability if you call it.
3. **Ask the OC** (press Q). An AI coordinator reads the situation, runs simulations, and recommends a call.
4. **Daily drill.** `/play?mode=daily` seeds the draft and defense from the date, so everyone gets the same roster options that day.

## The simulation

**Plays.** Run yards are normally distributed around the back's yards per carry, scaled by the defense (Box-Muller transform). A pass is completed with probability `((QB cmp% + receiver catch%) / 2) × pass D`, and a completion gains yards around the QB's yards per completion. Runs and catches burn 20–28 and 12–18 seconds; incompletions stop the clock after 5.

**The 3D field.** Built with three.js, no model files. Each player is modeled in code (helmet and facemask, shoulder pads, numbered jersey, pants, socks, cleats) on a joint hierarchy, sized by his listed height and weight, and dressed in his team's colors for that season (`lib/three/uniforms.ts` covers 32 teams, including uniform changes such as Denver's navy era and the Rams' move from navy and gold to royal and sol). Jersey numbers, heights and weights come from the nflverse season rosters. The engine's play result becomes keyframes for all 22 players; every frame, the scene samples those tracks, works out each player's speed and heading, and blends procedural animation: stances, a run cycle whose stride and lean scale with speed, backpedals, blocks, the QB's dropback and throw, the catch, dives and tackles, and a touchdown celebration. The ball moves from snap to hand to a parabolic pass to the catch. Phones get a lighter crowd and smaller shadow maps, and the old 2D field remains as a fallback where WebGL isn't available.

**Seeded randomness.** The engine never calls `Math.random` directly; every function takes an `rng` (mulberry32). That makes plays reproducible, which the tests, the daily drill and the simulator all rely on.

**Win probability (Monte Carlo).** From any situation, the game plays out the rest of the drive thousands of times with a simple coaching policy and counts touchdowns. Each play card's number forces that call first, then lets the policy finish the drive. Every call is compared using the same random seeds per trial (common random numbers), so differences between calls aren't drowned out by luck later in the drive. The model reports a standard error, and the coordinator treats overlapping intervals as a tie. About 7,500 drives run in a Web Worker in roughly 50 ms, so the field animation never stutters.

**What the model found.** The first version of the simulator showed that win probability went *up* as the clock ran down: for a sample team, a 75-yard Hail Mary with 5 seconds left won 35% of the time, versus 13% for playing the whole drive. Two engine bugs caused it:

- Completed passes were centered on yards per *attempt*, which already averages in incompletions, so incompletions were counted twice and normal drives were too hard.
- Deep "desperation" throws and Hail Marys kept the QB's full completion rate.

Completions now use yards per completion; deep shots complete at 75% of the normal rate; Hail Mary odds shrink with distance. On random real drafts the policy now wins about 7.6% from kickoff (7.1% before), but those wins come from the drive, and win probability falls as time runs out. A regression test (`never rewards running out the clock`) keeps it that way.

## AI features (Gemini API)

Both features are optional. Without `GEMINI_API_KEY` the game runs fully offline with a template commentator and a simulator-only coordinator.

- **Play-by-play** (`app/api/commentary`). The request starts at the snap and streams text back as plain chunks, so the call is ready when the play ends and types out as tokens arrive. The prompt gets the play as structured facts (exact yardage, down and distance, win-probability swing) and is told not to invent outcomes. If the stream hasn't started within 1.5 s, the engine's own description is used instead.
- **Ask the OC** (`app/api/coordinator`). A function-calling agent loop on the `@google/genai` SDK, with three tools: `get_situation` (scoreboard, roster, matchup odds), `simulate_plays` (the same Monte Carlo engine, running on the server), and `submit_recommendation` (a structured final answer). The UI shows the tool calls it made. If the API errors or the model doesn't submit, the route answers from the simulator alone.
- Requests and the model's function-call arguments are validated with Zod, and requests are rate-limited per IP with a token bucket.

## Engineering

| | |
|---|---|
| App | Next.js 14 (App Router), React 18, TypeScript |
| UI | Tailwind, Framer Motion, three.js (WebGL field, procedural players and animation), Web Audio (procedural sounds) |
| Simulation | Pure TypeScript engine with an injected seeded RNG; Monte Carlo in a Web Worker |
| AI | Gemini API via `@google/genai`: streaming, function calling, Zod validation |
| Quality | Vitest (engine, simulation, ratings, animation, AI schemas), ESLint, GitHub Actions CI |
| Design | Figma: tokens, components and screens designed before the rebuild |

```
app/
  page.tsx                 title screen
  play/page.tsx            draft → matchup intro → drive
  api/draft-pool           seeded player sampling
  api/commentary           streaming play-by-play
  api/coordinator          function-calling agent
lib/
  gameEngine.ts            the rules: one pure function per snap
  simulation.ts            Monte Carlo win probability
  simulation.worker.ts     runs it off the main thread
  playAnimation.ts         turns a play result into keyframes for 22 players
  three/                   3D field: stadium, player model, poses, uniforms, choreography
  ai/                      prompts, schemas, coordinator tools
tests/                     vitest suites
```

## Running it

```bash
npm install
npm run dev
```

Open http://localhost:3000. To turn on the AI features, copy `.env.example` to `.env.local` and set `GEMINI_API_KEY`.

```bash
npm test           # unit tests
npm run lint
npm run typecheck
npm run build
```

## Data

Player seasons come from nflverse data, processed by `scripts/build_full_dataset.py`; `lib/data/add_roster_details.js` adds jersey numbers, heights and weights from the nflverse season rosters. Uniforms use team colors only, with no logos. Player data and images belong to their respective owners; this project is for education and entertainment.
