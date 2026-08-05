import { Player, Defense, DraftState, GameState, PlayResult, TargetReceiver } from '@/types/game';

/**
 * Generates a normally distributed random number using the Box-Muller transform:
 * Z = mu + sigma * sqrt(-2 * ln(U1)) * cos(2 * pi * U2)
 */
export function generateGaussianRandom(mean: number, stdDev: number): number {
  let u1 = Math.random();
  let u2 = Math.random();
  
  // Ensure u1 is non-zero to prevent Math.log(0) resulting in -Infinity
  while (u1 === 0) u1 = Math.random();
  while (u2 === 0) u2 = Math.random();

  const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + z0 * stdDev;
}

/**
 * Calculates a random integer within a min/max range (inclusive)
 */
function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Executes a Run Play calculation
 */
export function executeRunPlay(
  rb: Player,
  defense: Defense
): { yardsGained: number; timeElapsed: number; description: string } {
  // Mean yards calculation scaled by defensive run rating
  const meanYards = rb.rushYardsPerAtt * defense.runDefRating;
  const stdDev = 3.5;
  
  const rawYards = generateGaussianRandom(meanYards, stdDev);
  let yardsGained = Math.round(rawYards);

  // Reasonable bounds for run play (-4 yards tackle for loss up to 60 yard breakout run)
  yardsGained = Math.max(-4, Math.min(60, yardsGained));

  // Run in-bounds clock runoff: 20-28 seconds
  const timeElapsed = randomInt(20, 28);

  let description = `${rb.name} takes the handoff up the middle for a gain of ${yardsGained} yards!`;
  if (yardsGained < 0) {
    description = `${rb.name} is met in the backfield by the ${defense.nickname} for a loss of ${Math.abs(yardsGained)} yards!`;
  } else if (yardsGained >= 15) {
    description = `BREAKOUT! ${rb.name} finds a seam, bounces off a tackle and bursts downfield for ${yardsGained} yards!`;
  }

  return { yardsGained, timeElapsed, description };
}

/**
 * Executes a Pass Play calculation
 */
export function executePassPlay(
  qb: Player,
  receiver: Player,
  defense: Defense,
  gameState?: GameState
): { yardsGained: number; isComplete: boolean; timeElapsed: number; description: string } {
  // Blended completion probability: average of QB completion % and Receiver catch %
  // Scaled by defense pass rating modifier
  const blendedCompPct = ((qb.completionPct + receiver.catchPct) / 2) * defense.passDefRating;
  
  // Roll 0-100
  const roll = Math.random() * 100;
  const isComplete = roll <= blendedCompPct;

  if (!isComplete) {
    // Incomplete pass clock runoff: 5 seconds
    const timeElapsed = 5;
    let description = `${qb.name} drops back, fires toward ${receiver.name}, but the pass falls incomplete!`;
    if (gameState && gameState.clockSeconds <= 5) {
      description = `HAIL MARY! ${qb.name} heaves a prayer into the endzone... but it's batted down!`;
    } else if (gameState && gameState.clockSeconds <= 30 && gameState.fieldPosition < 60) {
      description = `DESPERATION HEAVE! ${qb.name} launches a prayer deep downfield toward ${receiver.name}, but it falls incomplete!`;
    }
    return { yardsGained: 0, isComplete: false, timeElapsed, description };
  }

  // Completed pass: Mean yards calculated from QB YPA scaled by defense pass rating
  let meanYards = qb.passYardsPerAtt * defense.passDefRating;
  let stdDev = 6.2;
  
  // Late game desperation logic
  let isDesperation = false;
  let isHailMary = false;
  if (gameState && gameState.clockSeconds <= 5) {
    // Hail Mary to the endzone
    const yardsNeeded = 100 - gameState.fieldPosition;
    meanYards = yardsNeeded; 
    stdDev *= 2.0;
    isHailMary = true;
  } else if (gameState && gameState.clockSeconds <= 30 && gameState.fieldPosition < 60) {
    meanYards *= 2.5; // Attempt much longer throws
    stdDev *= 1.5;    // Higher variance
    isDesperation = true;
  }
  
  const rawYards = generateGaussianRandom(meanYards, stdDev);
  let yardsGained = Math.round(rawYards);

  // Minimum 1 yard for completed pass, cap at 75 yards (unless it's a Hail Mary that requires more)
  yardsGained = Math.max(1, Math.min(isHailMary ? 100 : 75, yardsGained));

  // Clock runoff for completed pass: 12 to 18 seconds
  const timeElapsed = randomInt(12, 18);

  let description = `${qb.name} connects with ${receiver.name} for a gain of ${yardsGained} yards!`;
  if (isHailMary && gameState && (gameState.fieldPosition + yardsGained >= 100)) {
    description = `MIRACLE! ${qb.name}'s Hail Mary is caught by ${receiver.name} in the endzone for a game-winning TOUCHDOWN!`;
  } else if (isDesperation && yardsGained >= 25) {
    description = `DESPERATION HEAVE! ${qb.name} launches a prayer downfield and ${receiver.name} pulls it down for a massive ${yardsGained}-yard gain!`;
  } else if (yardsGained >= 25) {
    description = `DEEP BOMB! ${qb.name} steps up in the pocket and launches down the sideline to ${receiver.name} for a massive ${yardsGained}-yard gain!`;
  }

  return { yardsGained, isComplete: true, timeElapsed, description };
}

/**
 * Processes state machine updates for a play
 */
export function processPlay(
  currentState: GameState,
  draftState: DraftState,
  playType: 'RUN' | 'PASS',
  targetSlot?: TargetReceiver
): { updatedState: GameState; lastPlay: PlayResult } {
  if (!draftState.qb || !draftState.rb || !draftState.defense) {
    throw new Error('Draft state incomplete');
  }

  let yardsGained = 0;
  let isComplete = true;
  let timeElapsed = 0;
  let playDescription = '';
  let targetPlayerName = '';

  if (playType === 'RUN') {
    targetPlayerName = draftState.rb.name;
    const result = executeRunPlay(draftState.rb, draftState.defense);
    yardsGained = result.yardsGained;
    timeElapsed = result.timeElapsed;
    playDescription = result.description;
  } else {
    // Pass play
    let receiverSlot: Player | null = draftState.wr1;
    if (targetSlot === 'WR2') receiverSlot = draftState.wr2;
    if (targetSlot === 'TE') receiverSlot = draftState.te;
    
    // Fallback if slot empty
    const receiver = receiverSlot || draftState.wr1 || draftState.rb;
    targetPlayerName = receiver.name;

    const result = executePassPlay(draftState.qb, receiver, draftState.defense, currentState);
    yardsGained = result.yardsGained;
    isComplete = result.isComplete;
    timeElapsed = result.timeElapsed;
    playDescription = result.description;
  }

  // Calculate new state variables
  const newFieldPosition = Math.min(100, currentState.fieldPosition + yardsGained);
  const newClockSeconds = Math.max(0, currentState.clockSeconds - timeElapsed);

  const isTouchdown = newFieldPosition >= 100;
  const isFirstDown = !isTouchdown && yardsGained >= currentState.distance;

  let newDown = currentState.down;
  let newDistance = currentState.distance;

  if (isFirstDown) {
    newDown = 1;
    newDistance = Math.min(10, 100 - newFieldPosition);
  } else if (!isTouchdown) {
    newDown = currentState.down + 1;
    newDistance = currentState.distance - yardsGained;
  }

  const isTurnoverOnDowns = !isTouchdown && newDown > 4 && !isFirstDown;
  const isTimeExpired = !isTouchdown && newClockSeconds <= 0;

  // Determine game status
  let newGameStatus = currentState.gameStatus;
  let endReason = currentState.endReason;

  if (isTouchdown) {
    newGameStatus = 'WON';
    endReason = 'TOUCHDOWN';
  } else if (isTurnoverOnDowns) {
    newGameStatus = 'LOST';
    endReason = 'TURNOVER_ON_DOWNS';
  } else if (isTimeExpired) {
    newGameStatus = 'LOST';
    endReason = 'TIME_EXPIRED';
  }

  // Call intensity for UI animations
  let callIntensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'TOUCHDOWN' = 'LOW';
  if (isTouchdown) {
    callIntensity = 'TOUCHDOWN';
  } else if (yardsGained >= 20 || isFirstDown) {
    callIntensity = 'HIGH';
  } else if (yardsGained >= 8) {
    callIntensity = 'MEDIUM';
  }

  const lastPlay: PlayResult = {
    playType,
    targetPlayerName,
    yardsGained,
    isComplete,
    timeElapsedSeconds: timeElapsed,
    isTouchdown,
    isFirstDown,
    isTurnoverOnDowns,
    description: playDescription,
    callIntensity,
  };

  const updatedState: GameState = {
    ...currentState,
    fieldPosition: newFieldPosition,
    clockSeconds: newClockSeconds,
    down: newDown,
    distance: Math.max(1, newDistance),
    lineOfGain: Math.min(100, newFieldPosition + Math.max(1, newDistance)),
    gameStatus: newGameStatus,
    endReason,
    playHistory: [...currentState.playHistory, lastPlay],
    totalPlays: currentState.totalPlays + 1,
    totalYards: currentState.totalYards + Math.max(0, yardsGained),
  };

  return { updatedState, lastPlay };
}

/**
 * Initializes fresh game state
 */
export function initializeGameState(): GameState {
  return {
    fieldPosition: 25, // Starting at own 25 yard line (75 yards to score)
    clockSeconds: 120, // 2 minutes (120s)
    down: 1,
    distance: 10,
    lineOfGain: 35,
    gameStatus: 'DRAFTING',
    playHistory: [],
    commentaryLog: [],
    totalPlays: 0,
    totalYards: 0,
  };
}
