# 2:00 Drill

![CI](https://github.com/uimolten/2mindrill/actions/workflows/ci.yml/badge.svg)

Down 17–21, two minutes left, ball on your own 25. Draft five real player-seasons, then call plays against one of 20 great NFL defenses, from the 1969 Vikings to the 2019 Patriots, and try to score before the clock runs out.

It plays like a football video game. You call one of nine plays, snap the ball and play quarterback: move in the pocket with W A S D, aim anywhere on the field with the mouse and click to throw, while the defense rushes, blitzes and covers in real time. It all happens in a three.js stadium with 22 players in the uniforms their teams wore that season. A statistical twin of every play drives your live win probability and an AI offensive coordinator you can ask for advice.

## How it plays

1. **Draft.** Open a pack for each slot (QB, RB, WR1, WR2, TE) and pick one of three real seasons from 2000–2023. Cards are rated 55–99 by percentile within position.
2. **Call it.** Nine plays (keys 1–9): inside zone and stretch runs, double slants and quick outs, dagger and comebacks, four verticals and post-dig, and a Hail Mary. Each card draws the routes and shows the odds and your win probability if you call it. You can change the call until the snap.
3. **Play it.** Space or a click snaps the ball. W A S D moves the QB (or the ball carrier after a handoff or catch), the mouse aims a reticle with the throw's arc. A click throws a lob; hold the button for half a second (a ring closes on the reticle) and a bullet goes on its own to wherever the mouse is: faster and flatter, but it can't go as far. Yellow rings mark open receivers. Hold the ball too long and you're sacked. The playbook slides up over the field before each snap and gets out of the way once you've called a play.
4. **Ask the OC** (press Q). An AI coordinator reads the situation, runs simulations, and recommends a call.
5. **Daily drill.** `/play?mode=daily` picks a lineup and defense from the date, the same for everyone. You get one try a day: the drive is saved as you go, so a refresh resumes it, and leaving mid-play counts as an incompletion. The result screen scores the drive and shows your percentile.

## The simulation

**Ratings from the real season.** Every rating comes from what the player did that year, not from a video game: QB accuracy from completion rate, completion percentage over expected and interception rate; deep accuracy and arm from yards per attempt, average depth of target and big plays, blended with an approximate scouting grade of each QB's arm (`lib/data/qbArmGrades.ts`, hand-entered and aged by season, not any game's official ratings), so Josh Allen out-throws Mac Jones and 2015 Manning has lost something since 2004; mobility from rushing per game and how rarely he was sacked; speed from his combine 40 time. Each stat is turned into a z-score against the same position in the same season, so a 2007 number is judged against 2007 (`lib/attributes.ts`, data from nflverse player stats and combine results). Defenses carry their real sacks, interceptions, blitz rate and coverage mix.

**The live play** (`lib/live/`). A fixed-step simulation of all 22 players at 60 Hz. Linemen engage and hold their blocks for a time drawn from the blocker-versus-rusher matchup; uncovered linemen climb to linebackers. Top speed and acceleration scale with each player's speed rating (and elusiveness), with extra grip for cuts. Receivers run the called routes; defenders play man (reading the receiver's moves a beat late, less so for better cover men) or zone, drift toward the receiver the QB stares at, blitz from the defense's real tendencies, and break on the ball after a reaction time. Pursuit takes intercept angles. A receiver only adjusts to a ball he can actually reach from his route, after reading it; an overthrow or a prayer is a jump ball for whoever gets there, and low throws through a defender's lane get tipped or picked. Throws follow a ballistic arc (a lob, or a faster, flatter bullet) whose speed and range come from the QB's arm; the landing spot scatters by distance, accuracy, moving and pressure. Catches, breakups, interceptions, tackles and broken tackles are rolled from the players' ratings. The defense picks its call without seeing yours. Bot playtests across seeds tuned it to realistic results: 3–4.5 yards a carry, about 55% on well-led short throws and 45–50% on well-led deep shots against all-time defenses, overthrows down to 38% and blind prayers to about 20%, and a sack in about 3 seconds if you hold the ball.

**The statistical twin** (`lib/gameEngine.ts`). Each play also has a probability model built from the same ratings (completion, yards, sack, scramble and interception odds by play type). It powers win probability, the coordinator and the 2D fallback field. Both the live play and the model produce the same `PlayOutcome`, which one function turns into the next game state (down, distance, clock rules, touchdowns, turnovers).

**The 3D field.** three.js with a rigged, animated player model made in Blender (`public/models/player.glb`), dressed per player in his team's colors that season (`lib/three/uniforms.ts` covers 32 teams, including uniform changes such as Denver's navy era and the Rams' move from navy and gold to royal and sol) and scaled to his listed height and weight. The model is built by `scripts/blender/build_player.py` with one level of subdivision, and its throw and catch are keyed poses joined by C1 splines, so the motion flows through each key: the QB lifts the ball to the ear, strides at the target, opens the hips before the shoulders and follows through to the opposite hip; the receiver reaches with his hands in a diamond, gives as the ball arrives and tucks it. Positions are interpolated between simulation ticks, gait changes cross-fade, and throws and catches on the move play on the upper body over the running legs. Each simulated player's action maps to an animation clip (stances, run and carry cycles, backpedal, pass set, block, the throw, timed so its release frame matches the ball, catch, dive, tackle, fall, celebration). A procedural player rig stands in until the model loads. The camera sits high behind the QB while you aim, follows the ball in the air, then the runner. Rendering (`lib/three/render.ts`): image-based lighting from a night-stadium environment, two shadow-casting floodlights (night games throw more than one shadow), MSAA, ground-truth ambient occlusion, bloom on the floodlights, filmic tone mapping and a broadcast-style grade; quality steps down on its own if the frame rate drops. The turf (`lib/three/grass.ts`) layers blade detail and a normal map over the painted field, with mowing stripes that change with the viewing angle. The bowl has two decks, a lit suite level and a roof with floodlight banks. Phones get a lighter crowd, no ambient occlusion and smaller shadow maps, and a 2D field remains as a fallback where WebGL isn't available.

**Seeded randomness.** The engine never calls `Math.random` directly; every function takes an `rng` (mulberry32). That makes plays reproducible, which the tests, the daily drill and the simulator all rely on.

**Win probability (Monte Carlo).** From any situation, the game plays out the rest of the drive thousands of times with a simple coaching policy and counts touchdowns. Each play card's number forces that call first, then lets the policy finish the drive. Every call is compared using the same random seeds per trial (common random numbers), so differences between calls aren't drowned out by luck later in the drive. The model reports a standard error, and the coordinator treats overlapping intervals as a tie. About 7,500 drives run in a Web Worker in roughly 50 ms, so the field animation never stutters.

**What the model found.** The first version of the simulator showed that win probability went *up* as the clock ran down: for a sample team, a 75-yard Hail Mary with 5 seconds left won 35% of the time, versus 13% for playing the whole drive. Two engine bugs caused it:

- Completed passes were centered on yards per *attempt*, which already averages in incompletions, so incompletions were counted twice and normal drives were too hard.
- Deep "desperation" throws and Hail Marys kept the QB's full completion rate.

Completions now use yards per completion and Hail Mary odds shrink with distance (and with the QB's arm). On random real drafts the policy now wins about 7.6% from kickoff (7.1% before), but those wins come from the drive, and win probability falls as time runs out. A regression test (`never rewards running out the clock`) keeps it that way.

**Daily percentile** (`lib/daily.ts`, `app/api/daily-result`). A touchdown scores 1,000 plus 5 per second left; anything else scores 10 per yard gained. With a Redis store connected, scores go into one sorted set per day under a random anonymous id, first score only, and you're ranked against everyone who played. Without a store, or until five others have played, you're ranked against 2,000 simulated drives with the same lineup, and the screen says so. To turn on the real ranking, add an Upstash Redis database to the Vercel project (Storage tab), which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Scores are reported by the browser, so treat the board as friendly rather than cheat-proof.

## Performance

The field is built to run cool on a laptop. Frames are capped near 60 a second on 120 Hz and faster screens (`lib/three/pacing.ts`), drop to 30 while the playbook is open, and stop behind the end screen. The crowd is drawn in blocks, so stands off camera are skipped and distant fans use a simpler shape. The shadow map is drawn once a frame, ambient occlusion runs at half resolution, and tone mapping, bloom and grading share one pass (`lib/three/render.ts`). To lift the cap, add `?fx=+uncapped` to the URL.

## AI features (Gemini API)

Both features are optional. Without `GEMINI_API_KEY` the game runs fully offline with a template commentator and a simulator-only coordinator.

- **Play-by-play** (`app/api/commentary`). The request starts at the snap and streams text back as plain chunks, so the call is ready when the play ends and types out as tokens arrive. The prompt gets the play as structured facts (exact yardage, down and distance, win-probability swing) and is told not to invent outcomes. If the stream hasn't started within 1.5 s, the engine's own description is used instead.
- **Ask the OC** (`app/api/coordinator`). A function-calling agent loop on the `@google/genai` SDK, with three tools: `get_situation` (scoreboard, roster, matchup odds), `simulate_plays` (the same Monte Carlo engine, running on the server), and `submit_recommendation` (a structured final answer). The UI shows the tool calls it made. If the API errors or the model doesn't submit, the route answers from the simulator alone.
- Requests and the model's function-call arguments are validated with Zod, and requests are rate-limited per IP with a token bucket.

## Engineering

| | |
|---|---|
| App | Next.js 14 (App Router), React 18, TypeScript |
| UI | Tailwind, Framer Motion, three.js (WebGL field, Blender player model and clips), Web Audio (procedural sounds) |
| Simulation | Pure TypeScript engine with an injected seeded RNG; Monte Carlo in a Web Worker |
| AI | Gemini API via `@google/genai`: streaming, function calling, Zod validation |
| Quality | Vitest (engine, live simulation, throw physics, ratings, Monte Carlo, AI schemas), ESLint, GitHub Actions CI |
| Design | Figma: tokens, components and screens designed before the rebuild |

```
app/
  page.tsx                 title screen
  play/page.tsx            draft → matchup intro → drive
  api/draft-pool           seeded player sampling
  api/commentary           streaming play-by-play
  api/coordinator          function-calling agent
lib/
  playbook.ts              the nine plays: routes, run paths, drops, statistical model
  attributes.ts            ratings from each player's real season
  live/                    the playable snap: 22-player simulation, throw physics, defensive calls
  gameEngine.ts            the rules: outcome → next game state, plus the statistical twin
  simulation.ts            Monte Carlo win probability
  simulation.worker.ts     runs it off the main thread
  playAnimation.ts         keyframes for the 2D fallback field
  three/                   3D field: stadium, player model and clips, uniforms, live scene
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

Player seasons come from nflverse data, processed by `scripts/build_full_dataset.py`; `lib/data/add_roster_details.js` adds jersey numbers, heights and weights from the nflverse season rosters, and `lib/data/add_season_stats.js` adds each season's detailed passing, rushing and receiving stats and combine 40 times. Uniforms use team colors only, with no logos. Player data and images belong to their respective owners; this project is for education and entertainment.
