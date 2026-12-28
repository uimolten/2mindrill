'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { defender, missTitle } from '@/lib/playDetail';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import { GameState, DraftState, PlayOutcome, PlayResult } from '@/types/game';
import { downAndDistance, formatClock, resolvePlay, yardLineLabel } from '@/lib/gameEngine';
import { PlayId, playById } from '@/lib/playbook';
import { LiveEvent, LivePlay } from '@/lib/live/livePlay';
import { mulberry32 } from '@/lib/rng';
import { fixturesEnabled } from '@/lib/devFixtures';
import { Field3D, FieldMode } from './game/Field3D';
import { Scorebug } from './game/Scorebug';
import { PlayCallTray } from './game/PlayCallTray';
import { Booth } from './game/Booth';
import { ResultBanner, BannerData } from './game/ResultBanner';
import { EndScreen } from './game/EndScreen';
import { WinProbability } from './game/WinProbability';
import { AskOcButton, CoordinatorPanel, CoordinatorStatus } from './game/CoordinatorPanel';
import { cadence, crowd, gasp, preloadStadium, setCrowdPressure, stadiumOff, stadiumOn, thud, whistle } from '@/lib/sound';
import { TUTORIAL_EVENT, Tutorial, tutorialPending } from './game/Tutorial';
import { useWinProbability } from '@/lib/useWinProbability';
import { winProbability } from '@/lib/simulation';
import { CommentaryStream, commentaryRequest, streamCommentary } from '@/lib/commentaryClient';
import type { CoordinatorAdvice } from '@/lib/ai/coordinator';

interface GameScreenProps {
  gameState: GameState;
  draftState: DraftState;
  onUpdateGameState: (newState: GameState) => void;
  onRematch: () => void;
  onResetGame: () => void;
  /** True while the matchup intro covers the field: no snaps or shortcuts yet. */
  paused?: boolean;
  /** Daily drill: one try, saved as it goes, with its own result panel and no replays. */
  daily?: DailyHooks;
}

export interface DailyHooks {
  onSnap: (playId: string) => void;
  onPicked: (playId: string) => void;
  onResolved: (after: GameState) => void;
  result: React.ReactNode;
}

/**
 * How loud the stands get before this snap, 0..1: late downs, the red zone and the last
 * seconds bring the place to its feet.
 */
export function crowdPressure(s: GameState): number {
  let p = 0.3;
  if (s.down === 3) p += 0.35;
  if (s.down === 4) p += 0.5;
  if (s.fieldPosition >= 80) p += 0.15;
  if (s.clockSeconds <= 30) p += 0.15;
  return Math.min(1, p);
}

/** Shakes an element like stands rocking under stomping fans, while `amount` > 0 (px). */
function useStadiumShake(ref: React.RefObject<HTMLElement | null>, amount: number) {
  useEffect(() => {
    const el = ref.current;
    if (!el || amount <= 0) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const t0 = performance.now();
    const ph = [Math.random() * 6, Math.random() * 6, Math.random() * 6];
    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      // Ease in over a second; a fast rattle riding on the beat of the stomps (~2.2 Hz)
      const k = Math.min(1, t) * amount * (0.55 + 0.45 * Math.max(0, Math.sin(t * 2.2 * Math.PI * 2)));
      const x = k * (Math.sin(t * 61 + ph[0]) * 0.6 + Math.sin(t * 37 + ph[1]) * 0.4);
      const y = k * (Math.sin(t * 53 + ph[2]) * 0.7 + Math.sin(t * 29 + ph[0]) * 0.3);
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      el.style.transform = '';
    };
  }, [ref, amount]);
}

interface Called {
  id: PlayId;
  live: LivePlay;
  seed: number;
}

interface InFlight {
  outcome: PlayOutcome;
  lastPlay: PlayResult;
  before: GameState;
  after: GameState;
  logId: string;
  commentary: CommentaryStream;
}

/** Who did it, or whose hands it went through, under the banner's headline. */
function creditLine(play: PlayResult): string | null {
  if (play.how === 'dropped') return `Off ${play.targetPlayerName}'s hands`;
  return play.by ? `By ${defender(play.by, 'a')}` : null;
}

/** The best extra fact about a gain, if there is one. */
function gainNote(play: PlayResult): string {
  if (play.brokenTackles) return ` · ${play.brokenTackles} broken ${play.brokenTackles === 1 ? 'tackle' : 'tackles'}`;
  if (play.how === 'contested_catch') return ' · Contested catch';
  if (play.how === 'open_catch') return ' · Wide open';
  return '';
}

function bannerFor(play: PlayResult, after: GameState): BannerData {
  const spot = yardLineLabel(after.fieldPosition);
  if (play.isTouchdown) return { kind: 'td', title: 'Touchdown', sub: `${play.targetPlayerName} · ${play.yardsGained} yds` };
  if (play.isInterception) return { kind: 'turnover', title: 'Intercepted', sub: creditLine(play) ?? 'The defense takes it away' };
  if (after.endReason === 'SAFETY') return { kind: 'turnover', title: 'Safety', sub: 'Down in your own end zone' };
  if (play.isTurnoverOnDowns) return { kind: 'turnover', title: 'Turnover on downs', sub: `${play.yardsGained} yds, short of the line` };
  if (after.endReason === 'TIME_EXPIRED') return { kind: 'time', title: 'Time expires', sub: `Ball on the ${spot}` };
  if (play.isSack) return { kind: 'loss', title: 'Sacked', sub: `${play.by ? `By ${defender(play.by, 'a')} · ` : ''}${play.yardsGained < 0 ? `Loss of ${-play.yardsGained} · ` : ''}${downAndDistance(after)}` };
  if (play.playType === 'PASS' && !play.isComplete) return { kind: 'incomplete', title: play.hitWhileThrowing ? 'Hit as he throws' : missTitle(play.how), sub: `${creditLine(play) ?? 'Clock stops'} · ${downAndDistance(after)}` };
  if (play.yardsGained < 0) return { kind: 'loss', title: `Loss of ${-play.yardsGained}`, sub: `${downAndDistance(after)} at the ${spot}` };
  if (play.isFirstDown) return { kind: 'first', title: play.yardsGained >= 20 ? 'Big play' : 'First down', sub: `+${play.yardsGained} yds · ${play.targetPlayerName}${gainNote(play)}` };
  return { kind: 'gain', title: `+${play.yardsGained}`, sub: `${play.outOfBounds ? 'Out of bounds · ' : ''}${downAndDistance(after)} at the ${spot}${gainNote(play)}` };
}

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

/** Development only: ?seed=N replays the same snaps, for matched captures (scripts/capture.mjs). */
const fixedSeed = (): number => {
  if (!fixturesEnabled || typeof window === 'undefined') return 0;
  return Number(new URLSearchParams(window.location.search).get('seed')) || 0;
};
const newSeed = () => fixedSeed() || Math.floor(Math.random() * 2 ** 31);

function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-grid min-w-6 place-items-center bg-chalk px-1.5 py-0.5 font-cond text-xs font-black text-stands-900">{children}</kbd>;
}

export const GameScreen: React.FC<GameScreenProps> = ({ gameState, draftState, onUpdateGameState, onRematch, onResetGame, paused = false, daily }) => {
  const fieldRef = useRef<HTMLDivElement>(null);
  const [called, setCalled] = useState<Called | null>(null);
  const [snapped, setSnapped] = useState(false);
  const [inFlight, setInFlight] = useState<InFlight | null>(null);
  const [snapSignal, setSnapSignal] = useState(0);
  const [fieldMode, setFieldMode] = useState<FieldMode>('loading');
  const [banner, setBanner] = useState<BannerData | null>(null);
  const [showEnd, setShowEnd] = useState(false);
  const [live, setLive] = useState<Record<string, { text: string; source: string }>>({});
  const [wpHistory, setWpHistory] = useState<number[]>([]);
  const [oc, setOc] = useState<CoordinatorStatus>({ kind: 'idle' });
  // The playbook sits over the field until a play is called; it can be reopened to change the call
  const [trayOpen, setTrayOpen] = useState(true);
  const shake = useAnimationControls();

  const isGameOver = gameState.gameStatus === 'WON' || gameState.gameStatus === 'LOST';
  // Plays can be called (and re-called) until the snap
  const canCall = !snapped && !inFlight && !isGameOver && !paused;

  // First game ever: walk through the controls once the matchup intro is done
  const [tutorial, setTutorial] = useState(false);
  useEffect(() => {
    if (!paused && tutorialPending()) setTutorial(true);
  }, [paused]);
  useEffect(() => {
    const open = () => setTutorial(true);
    window.addEventListener(TUTORIAL_EVENT, open);
    return () => window.removeEventListener(TUTORIAL_EVENT, open);
  }, []);

  // The stadium: a crowd under the whole drive that rises before big snaps
  useEffect(() => {
    preloadStadium();
    stadiumOn();
    return () => stadiumOff();
  }, []);
  const presnap = Boolean(called) && !snapped && !inFlight && !paused && !isGameOver;
  const pressure = crowdPressure(gameState);
  useEffect(() => {
    if (isGameOver) setCrowdPressure(0.15, 3);
    else if (presnap) setCrowdPressure(pressure, 2.5);
    else if (snapped && !inFlight) setCrowdPressure(0.45, 0.6);
    else setCrowdPressure(0.2, 2);
  }, [presnap, pressure, snapped, inFlight, isGameOver]);
  // The QB gets the offense set with a call of his own a beat after they line up
  useEffect(() => {
    if (!presnap || tutorial) return;
    const t = setTimeout(() => cadence('set', 0.8), 1300);
    return () => clearTimeout(t);
  }, [presnap, called?.seed, tutorial]);
  // Big downs: the stands rock until the snap
  useStadiumShake(fieldRef, presnap && !tutorial ? Math.max(0, pressure - 0.45) * 8 : 0);
  const busy = !canCall;
  // Each coordinator request gets an id; any newer request, snap, dismissal or reset invalidates older ones
  const ocRequest = useRef(0);
  const clearOc = useCallback(() => {
    ocRequest.current++;
    setOc({ kind: 'idle' });
  }, []);

  // Monte Carlo win probability, recomputed in a Web Worker after every play
  const wp = useWinProbability(gameState, draftState);
  const wpFresh = wp && wp.playIndex === gameState.totalPlays ? wp : null;
  useEffect(() => {
    if (!wp) return;
    setWpHistory((h) => [...h.slice(0, wp.playIndex), wp.evaluation.current.wp]);
  }, [wp]);

  // A new snap makes the coordinator's last answer stale
  useEffect(() => clearOc(), [gameState.totalPlays, clearOc]);

  const handleCall = useCallback(
    (id: PlayId) => {
      if (!canCall || gameState.gameStatus !== 'IN_PROGRESS') return;
      const seed = newSeed();
      setCalled({ id, seed, live: new LivePlay({ draft: draftState, play: playById(id), state: gameState, seed }) });
      thud(140, 0.25);
      setTrayOpen(false);
      // Bring the field into view if the page was scrolled down to the booth
      const box = fieldRef.current?.getBoundingClientRect();
      if (box && (box.top < -40 || box.top > window.innerHeight * 0.5)) {
        fieldRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [canCall, gameState, draftState]
  );

  // The latest hooks, without making every callback below depend on them
  const dailyRef = useRef(daily);
  dailyRef.current = daily;
  const calledId = called?.id;
  const handleSnap = useCallback(() => {
    if (calledId) dailyRef.current?.onSnap(calledId);
    setSnapped(true);
    cadence('hut', 1.1); // "Hut!"
    clearOc();
  }, [clearOc, calledId]);

  const handleEvent = useCallback((e: LiveEvent) => {
    switch (e.type) {
      case 'sack':
        thud(48, 0.7);
        crowd(0.35, 1);
        break;
      case 'hit':
        thud(48, 0.7);
        break;
      case 'tackle':
        thud(60, 0.45);
        whistle(0.3);
        break;
      case 'out_of_bounds':
      case 'incomplete':
      case 'drop':
      case 'breakup':
        whistle(0.3);
        break;
      case 'catch':
        crowd(0.45, 1.2);
        break;
      case 'broken_tackle':
      case 'escape':
        crowd(0.6, 1.4);
        break;
      case 'touchdown':
        crowd(1, 3);
        break;
      case 'interception':
        if (calledId) dailyRef.current?.onPicked(calledId);
        thud(40, 0.8);
        gasp(0.7);
        break;
    }
  }, [calledId]);

  const handleOutcome = useCallback(
    async (outcome: PlayOutcome) => {
      if (!called || inFlight) return;
      const before = gameState;
      const { updatedState: after, lastPlay } = resolvePlay(before, draftState, outcome, mulberry32(called.seed + 1));
      dailyRef.current?.onResolved(after);

      // Commentary: a quick main-thread estimate of the new win probability lets the booth react to big swings
      const wpBefore = wpFresh?.evaluation.current.wp;
      const wpAfter = wpBefore === undefined ? undefined : winProbability(after, draftState, { trials: 300 }).wp;
      const commentary = streamCommentary(
        commentaryRequest(lastPlay, before, after, draftState, wpBefore === undefined || wpAfter === undefined ? undefined : { before: wpBefore, after: wpAfter })
      );
      const logId = `log-${after.totalPlays}-${Date.now()}`;
      setInFlight({ outcome, lastPlay, before, after, logId, commentary });

      const b = bannerFor(lastPlay, after);
      setBanner(b);
      if (b.kind === 'td' || b.kind === 'turnover' || b.kind === 'time') {
        shake.start({ x: [0, -14, 12, -8, 6, 0], y: [0, 8, -6, 4, 0], transition: { duration: 0.5 } });
        thud(50, 0.8);
      } else if (b.kind === 'first') {
        thud(90, 0.5);
      }

      // Give the stream a moment to start; if it doesn't, the engine's own description is the call
      const streaming = await withTimeout(commentary.ready, 1500, false);
      if (streaming) commentary.subscribe((text, source) => setLive((m) => ({ ...m, [logId]: { text, source } })));
      else commentary.abort();

      onUpdateGameState({
        ...after,
        commentaryLog: [
          ...after.commentaryLog,
          {
            id: logId,
            text: lastPlay.description,
            intensity: lastPlay.callIntensity,
            timestamp: formatClock(after.clockSeconds),
            playDetails: `${lastPlay.playName ?? (lastPlay.playType === 'RUN' ? 'Run' : 'Pass')} · ${lastPlay.targetPlayerName} · ${lastPlay.playType === 'PASS' && !lastPlay.isComplete ? (lastPlay.isInterception ? 'Intercepted' : missTitle(lastPlay.how)) : `${lastPlay.yardsGained > 0 ? '+' : ''}${lastPlay.yardsGained} yds`}`,
          },
        ],
      });

      const over = after.gameStatus !== 'IN_PROGRESS';
      setTimeout(() => {
        setBanner(null);
        if (over) {
          setTimeout(() => setShowEnd(true), 300);
        } else {
          setCalled(null);
          setSnapped(false);
          setInFlight(null);
          setTrayOpen(true);
        }
      }, over ? 1900 : 1300);
    },
    [called, inFlight, gameState, draftState, wpFresh, onUpdateGameState, shake]
  );

  const resetLocal = () => {
    setCalled(null);
    setTrayOpen(true);
    setSnapped(false);
    setInFlight(null);
    setBanner(null);
    setShowEnd(false);
    setLive({});
    setWpHistory([]);
    clearOc();
  };

  const askOc = useCallback(async () => {
    if (!canCall || gameState.gameStatus !== 'IN_PROGRESS') return;
    const id = ++ocRequest.current;
    setOc({ kind: 'loading' });
    try {
      const { playHistory: _h, commentaryLog: _c, ...situation } = gameState;
      const { isComplete: _done, ...draft } = draftState;
      const res = await fetch('/api/coordinator', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: situation, draft }),
      });
      if (!res.ok) throw new Error(res.status === 429 ? 'The OC needs a breather. Try again in a few seconds.' : 'No answer from the booth.');
      const advice = (await res.json()) as CoordinatorAdvice;
      // Only show it if no play was run while we waited
      if (id === ocRequest.current) setOc({ kind: 'ready', advice });
    } catch (e) {
      if (id === ocRequest.current) setOc({ kind: 'error', message: e instanceof Error ? e.message : 'No answer from the booth.' });
    }
  }, [gameState, draftState, canCall]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'q' || e.key === 'Q') && !e.metaKey && !e.ctrlKey && !busy) askOc();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [askOc, busy]);

  const runAdvice = (advice: CoordinatorAdvice) => handleCall(advice.call);

  // The scorebug clock runs live once the ball is snapped, then winds the hurry-up off after the whistle
  const shownState = gameState;
  let clockFrom = gameState.clockSeconds;
  let clockTo = gameState.clockSeconds;
  let clockDuration = 0;
  if (inFlight) {
    clockFrom = Math.max(0, inFlight.before.clockSeconds - Math.round(inFlight.outcome.playSeconds));
    clockTo = inFlight.after.clockSeconds;
    clockDuration = 1;
  } else if (snapped) {
    clockTo = Math.max(0, gameState.clockSeconds - 30);
    clockDuration = gameState.clockSeconds - clockTo;
  }
  const play = called ? playById(called.id) : null;
  const won = gameState.gameStatus === 'WON';
  const progress = Math.min(1, Math.max(0, (shownState.fieldPosition - 25) / 75));

  return (
    <motion.div animate={shake} className="flex w-full flex-col">
      {/* Broadcast window */}
      <div ref={fieldRef} className="relative scroll-mt-20">
        <Field3D
          los={shownState.fieldPosition}
          lineToGain={shownState.lineOfGain}
          live={called?.live ?? null}
          seed={called?.seed ?? 0}
          controls={!paused && !inFlight && !isGameOver}
          snapSignal={snapSignal}
          gameState={gameState}
          defense={draftState.defense!}
          draft={draftState}
          onSnap={handleSnap}
          onEvent={handleEvent}
          onOutcome={handleOutcome}
          onMode={setFieldMode}
        />
        {/* What to do now */}
        <AnimatePresence>
          {play && !inFlight && !paused && !(trayOpen && !snapped) && (
            <motion.div
              key={snapped ? 'live' : 'set'}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none absolute bottom-12 right-3 z-10 flex max-w-[calc(100%-1.5rem)] justify-end md:bottom-auto md:right-6 md:top-5"
            >
              <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-2 bg-stands-900/85 px-4 py-2 font-cond text-sm font-semibold text-chalk backdrop-blur">
                {!snapped ? (
                  <>
                    <span className="font-bold text-fd">{play.name}</span>
                    <span className="hidden items-center gap-1.5 md:flex"><Key>Space</Key> or click the field to snap</span>
                    <span className="md:hidden">Tap the field to snap</span>
                    <button
                      type="button"
                      onClick={() => setTrayOpen(true)}
                      className="bg-stands-700 px-3 py-1 font-cond text-sm font-bold text-chalk hover:bg-stands-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-fd"
                    >
                      Change play
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnapSignal((n) => n + 1)}
                      className="bg-pylon px-3 py-1 font-cond text-sm font-black text-stands-900 hover:bg-fd focus-visible:outline focus-visible:outline-2 focus-visible:outline-fd"
                    >
                      Snap
                    </button>
                  </>
                ) : fieldMode === '2d' ? (
                  <span>Play running…</span>
                ) : play.type === 'PASS' ? (
                  <>
                    <span className="hidden items-center gap-1.5 md:flex [@media(pointer:coarse)]:!hidden"><Key>W</Key><Key>A</Key><Key>S</Key><Key>D</Key> move</span>
                    <span className="hidden items-center gap-1.5 md:flex [@media(pointer:coarse)]:!hidden"><Key>Mouse</Key> aim</span>
                    <span className="hidden items-center gap-1.5 md:flex [@media(pointer:coarse)]:!hidden"><Key>Click</Key> lob</span>
                    <span className="hidden items-center gap-1.5 md:flex [@media(pointer:coarse)]:!hidden"><Key>Hold</Key> bullet</span>
                    <span className="md:hidden [@media(pointer:coarse)]:!hidden">Tap to lob, hold for a bullet</span>
                    <span className="hidden [@media(pointer:coarse)]:!inline">Stick to move · tap a receiver to throw</span>
                    <span className="hidden text-chalk-dim md:inline">Yellow ring: open receiver</span>
                  </>
                ) : (
                  <span className="flex items-center gap-1.5"><span className="hidden items-center gap-1.5 md:flex"><Key>W</Key><Key>A</Key><Key>S</Key><Key>D</Key></span> <span className="hidden md:inline">steer the runner</span><span className="md:hidden">Runner is going</span></span>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="absolute left-3 top-3 z-10 md:left-6 md:top-5">
          <Scorebug
            defense={draftState.defense!}
            scoreYou={won ? 23 : 17}
            scoreThem={21}
            clockFrom={clockFrom}
            clockTo={clockTo}
            clockDuration={clockDuration}
            down={shownState.down}
            distance={shownState.distance}
            fieldPosition={shownState.fieldPosition}
            goalToGo={shownState.lineOfGain >= 100}
          />
        </div>
        {/* Drive progress */}
        <div className="absolute bottom-3 left-3 right-3 z-10 flex items-center gap-3 md:left-6 md:right-6" aria-label={`${100 - shownState.fieldPosition} yards to the end zone`}>
          <span className="font-cond text-sm font-bold text-chalk">{100 - shownState.fieldPosition} to go</span>
          <div className="relative h-1.5 flex-1 bg-white/15">
            <motion.div className="absolute inset-y-0 left-0 bg-gradient-to-r from-los to-fd" initial={false} animate={{ width: `${progress * 100}%` }} transition={{ type: 'spring', stiffness: 60, damping: 16 }} />
          </div>
          <span className="font-cond text-sm font-bold text-def">{draftState.defense!.abbr} end zone</span>
        </div>
        {/* The playbook: over the field between plays, gone once the ball is snapped */}
        <AnimatePresence>
          {canCall && trayOpen && (
            <motion.div
              key="tray"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="absolute inset-x-0 bottom-0 z-20 max-h-[58%] overflow-y-auto overscroll-contain bg-gradient-to-t from-stands-950 via-stands-950/95 to-stands-950/80 px-3 pb-4 pt-3 backdrop-blur-sm md:max-h-[52%] md:px-6"
            >
              <div className="mx-auto max-w-7xl">
                <div className="mb-3 flex items-baseline justify-between gap-3">
                  <h2 className="type-display slant text-2xl text-chalk md:text-3xl">Call the play</h2>
                  <div className="flex items-center gap-3">
                    <span className="hidden font-cond text-sm font-semibold text-chalk-dim sm:inline">
                      {called ? 'Change the call, or close this and snap it' : `${downAndDistance(shownState)} · Press 1–9`}
                    </span>
                    <AskOcButton disabled={busy} loading={oc.kind === 'loading'} onAsk={askOc} />
                    {called && (
                      <button
                        type="button"
                        onClick={() => setTrayOpen(false)}
                        className="bg-stands-700 px-3 py-1.5 font-cond text-sm font-bold text-chalk hover:bg-stands-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-fd"
                      >
                        Close
                      </button>
                    )}
                  </div>
                </div>
                <CoordinatorPanel status={oc} disabled={busy} onAsk={askOc} onRun={runAdvice} onDismiss={clearOc} />
                <PlayCallTray
                  draftState={draftState}
                  gameState={shownState}
                  disabled={busy}
                  onCall={handleCall}
                  selected={called?.id ?? null}
                  analytics={wpFresh?.evaluation}
                  ocPick={oc.kind === 'ready' ? oc.advice.call : null}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>{tutorial && <Tutorial onClose={() => setTutorial(false)} />}</AnimatePresence>
        <AnimatePresence>{banner && <ResultBanner key={inFlight?.logId ?? banner.kind} data={banner} />}</AnimatePresence>
      </div>

      {/* The booth: win probability and the call of each play */}
      <div className="mx-auto w-full max-w-3xl px-3 py-4 md:px-6">
        <Booth log={gameState.commentaryLog} live={live}>
          <WinProbability history={wpHistory} result={wpFresh} />
        </Booth>
      </div>

      <AnimatePresence>
        {showEnd && (
          <EndScreen
            gameState={gameState}
            draftState={draftState}
            onRematch={() => { resetLocal(); onRematch(); }}
            onNewDraft={() => { resetLocal(); onResetGame(); }}
            once={Boolean(daily)}
          >
            {daily?.result}
          </EndScreen>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
