import { defender, missText } from '@/lib/playDetail';
import type { CommentaryRequest } from './schemas';
import { formatClock, ordinal, yardLineLabel, yards } from '@/lib/gameEngine';

export const COMMENTARY_SYSTEM = `You are the play-by-play voice of a TV broadcast, calling the final two minutes of a football game. The offense trails 17-21 and needs a touchdown.

You get the facts of one play as JSON. Call it like a live broadcast: one or two sentences, at most 45 words, plain text with no markdown or quotation marks.

The facts are the ground truth. Use the exact yardage and names given and never invent a different result, penalty, injury, formation or defensive scheme. Only say the offense moved the chains or got a first down if the facts say "First down". Say whether the drive moved the chains or what down it is now when that matters. When win probability moved a lot, you may mention the swing in words ("that changes everything"), not as a percentage. A touchdown gets your biggest call; an interception, a safety, a turnover on downs or the clock running out ends the game for the offense.`;

function spot(fieldPosition: number) {
  return fieldPosition >= 100 ? 'the end zone' : `the ${yardLineLabel(fieldPosition)}`;
}

function playLine(req: CommentaryRequest): string {
  const { play } = req;
  const called = play.playName ? ` (${play.playName})` : '';
  if (play.isSack) return `${req.quarterback} drops back to pass${called} and is sacked`;
  if (play.isScramble) return `${req.quarterback} drops back${called}, escapes the pocket and scrambles`;
  if (play.playType === 'RUN') return `Handoff to ${play.targetPlayerName}${called}`;
  return `${req.quarterback} throws to ${play.targetPlayerName}${play.isHailMary ? ' (Hail Mary)' : called}`;
}

/** The facts block sent to the model, written so it can't misread the outcome. */
export function commentaryFacts(req: CommentaryRequest) {
  const { play, before, after } = req;
  return {
    play: playLine(req),
    result: play.isInterception
      ? `Intercepted by ${play.by ? defender(play.by, 'a') : 'the defense'}, game over`
      : play.playType === 'PASS' && !play.isComplete
        ? `Incomplete pass${play.hitWhileThrowing ? ' (the QB was hit as he threw)' : play.how ? ` (${missText(play, req.quarterback, play.targetPlayerName)})` : ''}, no gain, clock stops`
        : `${play.isSack ? 'Sacked, loss' : play.yardsGained >= 0 ? 'Gain' : 'Loss'} of ${yards(Math.abs(play.yardsGained))}${play.outOfBounds ? ', out of bounds, clock stops' : ''}`,
    before: `${ordinal(before.down)} & ${before.distance} at ${spot(before.fieldPosition)}, ${formatClock(before.clockSeconds)} left`,
    after: play.isTouchdown
      ? 'TOUCHDOWN, game won'
      : play.isInterception
        ? 'Interception, game over'
        : after.endReason === 'SAFETY'
          ? 'Safety, game over'
          : play.isTurnoverOnDowns
        ? 'Turnover on downs, game over'
        : after.endReason === 'TIME_EXPIRED'
          ? 'Time expired, game over'
          : `${play.isFirstDown ? 'First down. ' : ''}${ordinal(after.down)} & ${after.distance} at ${spot(after.fieldPosition)}, ${formatClock(after.clockSeconds)} left`,
    defense: `${req.defense.year} ${req.defense.team} (${req.defense.nickname})`,
    ...(req.winProbability && {
      winProbability: `${Math.round(req.winProbability.before * 100)}% before the snap, ${Math.round(req.winProbability.after * 100)}% after`,
    }),
  };
}

/** Offline commentator: used when no API key is set or the API call fails. */
export function fallbackCommentary(req: CommentaryRequest): string {
  const { play, after } = req;
  const who = play.targetPlayerName;
  const qb = req.quarterback;
  const gain = play.yardsGained;

  if (play.isTouchdown) {
    return play.isHailMary
      ? `He heaves it to the end zone... ${who} comes down with it! A Hail Mary touchdown and the game is over!`
      : `Touchdown! ${who} gets in from ${yards(gain)} out and they've done it, the drive is complete and the game is won!`;
  }
  if (play.isInterception) {
    return `Picked off! ${qb} throws for ${who} and the ${req.defense.nickname} come down with it. That ends the comeback.`;
  }
  if (after.endReason === 'SAFETY') {
    return `${qb} is dragged down in his own end zone. Safety, and that's the ballgame.`;
  }
  if (play.isTurnoverOnDowns) {
    return `Stopped short! The ${req.defense.nickname} hold on fourth down and that will do it. Turnover on downs.`;
  }
  if (after.endReason === 'TIME_EXPIRED') {
    return `And the clock hits zero. ${who} ${gain > 0 ? `picks up ${yards(gain)}` : 'is brought down'}, but time has run out on this drive.`;
  }
  if (play.playType === 'PASS' && !play.isComplete && play.hitWhileThrowing) {
    return `${qb} takes a shot as he releases and the ball wobbles short of ${who}. Incomplete; ${ordinal(after.down)} and ${after.distance}.`;
  }
  if (play.playType === 'PASS' && !play.isComplete && play.how) {
    return `${missText(play, qb, who)} The clock stops; ${ordinal(after.down)} and ${after.distance} coming up.`;
  }
  if (play.playType === 'PASS' && !play.isComplete) {
    return `${qb} looks for ${who}, and it's incomplete. The clock stops; ${ordinal(after.down)} and ${after.distance} coming up.`;
  }
  if (play.isSack) {
    return `Sacked! The ${req.defense.nickname} get to ${qb} for a loss of ${yards(-gain)}, and the clock is running. ${ordinal(after.down)} and ${after.distance}.`;
  }
  if (play.isScramble && gain > 0) {
    return `${qb} escapes the rush and takes off for ${yards(gain)}${play.outOfBounds ? ', then steps out to stop the clock' : ''}. ${play.isFirstDown ? 'First down!' : `${ordinal(after.down)} and ${after.distance}.`}`;
  }
  if (play.outOfBounds && gain > 0) {
    return `${who} picks up ${yards(gain)} and gets out of bounds to stop the clock. ${play.isFirstDown ? 'First down!' : `${ordinal(after.down)} and ${after.distance}.`}`;
  }
  if (gain < 0) {
    return `${who} is dropped behind the line for a loss of ${yards(-gain)}. That hurts: ${ordinal(after.down)} and ${after.distance} now.`;
  }
  if (gain >= 20) {
    return `Big play! ${who} breaks free for ${yards(gain)} and the offense is flying down the field!`;
  }
  if (play.isFirstDown) {
    return `${who} picks up ${yards(gain)} and that moves the chains. First down, and they hurry to the line.`;
  }
  if (gain === 0) {
    return `${who} is stopped for no gain. ${ordinal(after.down)} and ${after.distance}, and the clock is running.`;
  }
  return `${who} for ${yards(gain)}. ${ordinal(after.down)} and ${after.distance} at the ${yardLineLabel(after.fieldPosition)}, and the clock keeps running.`;
}
