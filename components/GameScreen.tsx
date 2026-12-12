'use client';

import React, { useCallback, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import { GameState, DraftState, PlayResult } from '@/types/game';
import { downAndDistance, formatClock, processPlay, yardLineLabel } from '@/lib/gameEngine';
import { PlayScript, buildPlayScript } from '@/lib/playAnimation';
import { BroadcastField } from './game/BroadcastField';
import { Scorebug } from './game/Scorebug';
import { PlayCallTray, PlayCall } from './game/PlayCallTray';
import { Booth } from './game/Booth';
import { ResultBanner, BannerData } from './game/ResultBanner';
import { EndScreen } from './game/EndScreen';
import { crowd, thud, whistle } from '@/lib/sound';

interface GameScreenProps {
  gameState: GameState;
  draftState: DraftState;
  onUpdateGameState: (newState: GameState) => void;
  onRematch: () => void;
  onResetGame: () => void;
}

interface InFlight {
  script: PlayScript;
  lastPlay: PlayResult;
  before: GameState;
  after: GameState;
  commentary: Promise<{ text: string; intensity: PlayResult['callIntensity'] }>;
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

async function fetchCommentary(play: PlayResult, before: GameState, after: GameState, draft: DraftState) {
  const fallback = { text: play.description, intensity: play.callIntensity };
  try {
    const res = await fetch('/api/simulate-play', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playType: play.playType,
        ballCarrierOrTarget: play.targetPlayerName,
        quarterbackName: draft.qb?.name ?? 'Quarterback',
        defenseName: draft.defense?.team ?? 'Defense',
        yardsGained: play.yardsGained,
        isCompletion: play.isComplete,
        previousState: { down: before.down, distance: before.distance, fieldPosition: before.fieldPosition, clockSeconds: before.clockSeconds },
        newState: { down: after.down, distance: after.distance, fieldPosition: after.fieldPosition, clockSeconds: after.clockSeconds, gameStatus: after.gameStatus },
      }),
    });
    const data = await res.json();
    return data.success && data.commentary ? { text: data.commentary as string, intensity: (data.callIntensity ?? play.callIntensity) as PlayResult['callIntensity'] } : fallback;
  } catch {
    return fallback;
  }
}

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export const GameScreen: React.FC<GameScreenProps> = ({ gameState, draftState, onUpdateGameState, onRematch, onResetGame }) => {
  const [inFlight, setInFlight] = useState<InFlight | null>(null);
  const [playKey, setPlayKey] = useState(0);
  const [banner, setBanner] = useState<BannerData | null>(null);
  const [showEnd, setShowEnd] = useState(false);
  const shake = useAnimationControls();
  const busyRef = useRef(false);

  const isGameOver = gameState.gameStatus === 'WON' || gameState.gameStatus === 'LOST';
  const busy = Boolean(inFlight) || isGameOver;

  const handleCall = useCallback(
    (call: PlayCall) => {
      if (busyRef.current || gameState.gameStatus !== 'IN_PROGRESS') return;
      busyRef.current = true;
      const { updatedState, lastPlay } = processPlay(gameState, draftState, call.type, call.type === 'PASS' ? call.slot : undefined);
      const script = buildPlayScript(lastPlay);
      thud(70, 0.5); // "Hut!"
      if (lastPlay.yardsGained >= 15 || lastPlay.isTouchdown) setTimeout(() => crowd(0.8, script.duration + 0.6), script.duration * 450);
      setInFlight({ script, lastPlay, before: gameState, after: updatedState, commentary: fetchCommentary(lastPlay, gameState, updatedState, draftState) });
      setPlayKey((k) => k + 1);
    },
    [gameState, draftState]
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

    const c = await withTimeout(commentary, 2500, { text: lastPlay.description, intensity: lastPlay.callIntensity });
    onUpdateGameState({
      ...after,
      commentaryLog: [
        ...after.commentaryLog,
        {
          id: `log-${after.totalPlays}-${Date.now()}`,
          text: c.text,
          intensity: c.intensity,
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
    busyRef.current = false;
  };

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
        <BroadcastField
          los={inFlight ? inFlight.before.fieldPosition : shownState.fieldPosition}
          lineToGain={inFlight ? inFlight.before.lineOfGain : shownState.lineOfGain}
          script={inFlight?.script ?? null}
          playKey={playKey}
          defense={draftState.defense!}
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
            <span className="font-cond text-sm font-semibold text-chalk-dim">
              {inFlight ? 'Play running…' : `${downAndDistance(shownState)} · Press 1–4`}
            </span>
          </div>
          <PlayCallTray draftState={draftState} gameState={shownState} disabled={busy} onCall={handleCall} />
        </div>
        <Booth log={gameState.commentaryLog} />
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
