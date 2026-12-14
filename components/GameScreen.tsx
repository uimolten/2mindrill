'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import { GameState, DraftState, PlayResult } from '@/types/game';
import { downAndDistance, formatClock, processPlay, yardLineLabel } from '@/lib/gameEngine';
import { PlayScript, buildPlayScript } from '@/lib/playAnimation';
import { Field3D } from './game/Field3D';
import { Scorebug } from './game/Scorebug';
import { PlayCallTray, PlayCall } from './game/PlayCallTray';
import { Booth } from './game/Booth';
import { ResultBanner, BannerData } from './game/ResultBanner';
import { EndScreen } from './game/EndScreen';
import { WinProbability } from './game/WinProbability';
import { AskOcButton, CoordinatorPanel, CoordinatorStatus } from './game/CoordinatorPanel';
import { crowd, thud, whistle } from '@/lib/sound';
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
}

interface InFlight {
  script: PlayScript;
  lastPlay: PlayResult;
  before: GameState;
  after: GameState;
  logId: string;
  commentary: CommentaryStream;
}

function bannerFor(play: PlayResult, after: GameState): BannerData {
  const spot = yardLineLabel(after.fieldPosition);
  if (play.isTouchdown) return { kind: 'td', title: 'Touchdown', sub: `${play.targetPlayerName} · ${play.yardsGained} yds` };
  if (play.isTurnoverOnDowns) return { kind: 'turnover', title: 'Turnover on downs', sub: `${play.yardsGained} yds, short of the line` };
  if (after.endReason === 'TIME_EXPIRED') return { kind: 'time', title: 'Time expires', sub: `Ball on the ${spot}` };
  if (play.playType === 'PASS' && !play.isComplete) return { kind: 'incomplete', title: 'Incomplete', sub: `Clock stops · ${downAndDistance(after)}` };
  if (play.yardsGained < 0) return { kind: 'loss', title: `Loss of ${-play.yardsGained}`, sub: `${downAndDistance(after)} at the ${spot}` };
  if (play.isFirstDown) return { kind: 'first', title: play.yardsGained >= 20 ? 'Big play' : 'First down', sub: `+${play.yardsGained} yds · ${play.targetPlayerName}` };
  return { kind: 'gain', title: `+${play.yardsGained}`, sub: `${downAndDistance(after)} at the ${spot}` };
}

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export const GameScreen: React.FC<GameScreenProps> = ({ gameState, draftState, onUpdateGameState, onRematch, onResetGame, paused = false }) => {
  const [inFlight, setInFlight] = useState<InFlight | null>(null);
  const [playKey, setPlayKey] = useState(0);
  const [banner, setBanner] = useState<BannerData | null>(null);
  const [showEnd, setShowEnd] = useState(false);
  const [live, setLive] = useState<Record<string, { text: string; source: string }>>({});
  const [wpHistory, setWpHistory] = useState<number[]>([]);
  const [oc, setOc] = useState<CoordinatorStatus>({ kind: 'idle' });
  const shake = useAnimationControls();
  const busyRef = useRef(false);

  const isGameOver = gameState.gameStatus === 'WON' || gameState.gameStatus === 'LOST';
  const busy = Boolean(inFlight) || isGameOver || paused;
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
    (call: PlayCall) => {
      if (busyRef.current || paused || gameState.gameStatus !== 'IN_PROGRESS') return;
      busyRef.current = true;
      const { updatedState, lastPlay } = processPlay(gameState, draftState, call.type, call.type === 'PASS' ? call.slot : undefined);
      const script = buildPlayScript(lastPlay);
      thud(70, 0.5); // "Hut!"
      if (lastPlay.yardsGained >= 15 || lastPlay.isTouchdown) setTimeout(() => crowd(0.8, script.duration + 0.6), script.duration * 450);

      // Ask for commentary at the snap so it streams in as the play ends.
      // A quick main-thread estimate of the new win probability lets the booth react to big swings.
      const wpBefore = wpFresh?.evaluation.current.wp;
      const wpAfter = wpBefore === undefined ? undefined : winProbability(updatedState, draftState, { trials: 300 }).wp;
      const commentary = streamCommentary(
        commentaryRequest(lastPlay, gameState, updatedState, draftState, wpBefore === undefined || wpAfter === undefined ? undefined : { before: wpBefore, after: wpAfter })
      );
      const logId = `log-${updatedState.totalPlays}-${Date.now()}`;
      setInFlight({ script, lastPlay, before: gameState, after: updatedState, logId, commentary });
      setPlayKey((k) => k + 1);
      clearOc();
    },
    [gameState, draftState, wpFresh, paused, clearOc]
  );

  const handlePlayEnd = useCallback(async () => {
    if (!inFlight) return;
    const { lastPlay, after, commentary } = inFlight;
    const b = bannerFor(lastPlay, after);
    setBanner(b);
    whistle(0.3);
    if (b.kind === 'td' || b.kind === 'turnover' || b.kind === 'time') {
      shake.start({ x: [0, -14, 12, -8, 6, 0], y: [0, 8, -6, 4, 0], transition: { duration: 0.5 } });
      thud(50, 0.8);
    } else if (b.kind === 'first') {
      thud(90, 0.5);
    }

    // Give the stream a moment to start; if it doesn't, the engine's own description is the call
    const streaming = await withTimeout(commentary.ready, 1500, false);
    if (streaming) commentary.subscribe((text, source) => setLive((m) => ({ ...m, [inFlight.logId]: { text, source } })));
    else commentary.abort();

    onUpdateGameState({
      ...after,
      commentaryLog: [
        ...after.commentaryLog,
        {
          id: inFlight.logId,
          text: lastPlay.description,
          intensity: lastPlay.callIntensity,
          timestamp: formatClock(after.clockSeconds),
          playDetails: `${lastPlay.playType === 'RUN' ? 'Run' : 'Pass'} · ${lastPlay.targetPlayerName} · ${lastPlay.yardsGained > 0 ? '+' : ''}${lastPlay.yardsGained} yds`,
        },
      ],
    });

    const over = after.gameStatus !== 'IN_PROGRESS';
    setTimeout(() => {
      setBanner(null);
      if (over) {
        setTimeout(() => setShowEnd(true), 300);
      } else {
        setInFlight(null);
        busyRef.current = false;
      }
    }, over ? 1900 : 1300);
  }, [inFlight, onUpdateGameState, shake]);

  const resetLocal = () => {
    setInFlight(null);
    setBanner(null);
    setShowEnd(false);
    setLive({});
    setWpHistory([]);
    clearOc();
    busyRef.current = false;
  };

  const askOc = useCallback(async () => {
    if (busyRef.current || paused || gameState.gameStatus !== 'IN_PROGRESS') return;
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
  }, [gameState, draftState, paused]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'q' || e.key === 'Q') && !e.metaKey && !e.ctrlKey && !busy) askOc();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [askOc, busy]);

  const runAdvice = (advice: CoordinatorAdvice) =>
    handleCall(advice.call === 'RUN' ? { type: 'RUN' } : { type: 'PASS', slot: advice.call });

  // While a play runs, the scorebug ticks from the old clock to the new one
  const shownState = gameState;
  const clockFrom = inFlight ? inFlight.before.clockSeconds : gameState.clockSeconds;
  const clockTo = inFlight ? inFlight.after.clockSeconds : gameState.clockSeconds;
  const won = gameState.gameStatus === 'WON';
  const progress = Math.min(1, Math.max(0, (shownState.fieldPosition - 25) / 75));

  return (
    <motion.div animate={shake} className="flex w-full flex-col">
      {/* Broadcast window */}
      <div className="relative">
        <Field3D
          los={inFlight ? inFlight.before.fieldPosition : shownState.fieldPosition}
          lineToGain={inFlight ? inFlight.before.lineOfGain : shownState.lineOfGain}
          script={inFlight?.script ?? null}
          playKey={playKey}
          defense={draftState.defense!}
          draft={draftState}
          onPlayEnd={handlePlayEnd}
        />
        <div className="absolute left-3 top-3 z-10 md:left-6 md:top-5">
          <Scorebug
            defense={draftState.defense!}
            scoreYou={won ? 23 : 17}
            scoreThem={21}
            clockFrom={clockFrom}
            clockTo={clockTo}
            clockDuration={inFlight ? inFlight.script.duration : 0}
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
        <AnimatePresence>{banner && <ResultBanner key={`${playKey}-${banner.kind}`} data={banner} />}</AnimatePresence>
      </div>

      {/* Control deck */}
      <div className="mx-auto grid w-full max-w-7xl gap-4 px-3 py-4 md:px-6 lg:grid-cols-[1fr_380px]">
        <div>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="type-display slant text-3xl text-chalk">Call the play</h2>
            <div className="flex items-center gap-3">
              <span className="hidden font-cond text-sm font-semibold text-chalk-dim sm:inline">
                {inFlight ? 'Play running…' : `${downAndDistance(shownState)} · Press 1–4`}
              </span>
              <AskOcButton disabled={busy} loading={oc.kind === 'loading'} onAsk={askOc} />
            </div>
          </div>
          <CoordinatorPanel status={oc} disabled={busy} onAsk={askOc} onRun={runAdvice} onDismiss={clearOc} />
          <PlayCallTray
            draftState={draftState}
            gameState={shownState}
            disabled={busy}
            onCall={handleCall}
            analytics={wpFresh?.evaluation}
            ocPick={oc.kind === 'ready' ? oc.advice.call : null}
          />
        </div>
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
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
};
