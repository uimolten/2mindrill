import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

interface PlayCommentaryRequest {
  playType: 'RUN' | 'PASS';
  ballCarrierOrTarget: string;
  quarterbackName: string;
  defenseName: string;
  yardsGained: number;
  isCompletion: boolean;
  previousState: {
    down: number;
    distance: number;
    fieldPosition: number;
    clockSeconds: number;
  };
  newState: {
    down: number;
    distance: number;
    fieldPosition: number;
    clockSeconds: number;
    gameStatus: string;
  };
}

export async function POST(request: NextRequest) {
  try {
    const body: PlayCommentaryRequest = await request.json();

    const {
      playType,
      ballCarrierOrTarget,
      quarterbackName,
      defenseName,
      yardsGained,
      isCompletion,
      previousState,
      newState,
    } = body;

    // Check for Gemini API key
    const apiKey = process.env.GEMINI_API_KEY;

    if (apiKey && apiKey.trim() !== '') {
      try {
        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({
          model: 'gemini-1.5-flash',
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.8,
          },
        });

        const prompt = `You are a legendary, high-energy NFL color commentator (like Al Michaels or Tony Romo) calling a dramatic 2-minute drill.
        
Current Play Scenario:
- Play Type: ${playType}
- Quarterback: ${quarterbackName}
- Primary Target/Ball Carrier: ${ballCarrierOrTarget}
- Opposing Defense: ${defenseName}
- Math Calculated Outcome: ${yardsGained} yards gained. (Pass Complete: ${isCompletion})
- Previous Field Position: ${previousState.fieldPosition}-yard line | Down: ${previousState.down} & ${previousState.distance} | Clock: ${previousState.clockSeconds}s
- New Field Position: ${newState.fieldPosition}-yard line | New Down: ${newState.down} & ${newState.distance} | Game Status: ${newState.gameStatus}

STRICT GROUND TRUTH RULES:
1. You MUST strictly adhere to the exact outcome provided (${yardsGained} yards gained). Do NOT invent a different yardage number.
2. If newState.gameStatus === 'WON', describe an ELECTRIFYING GAME-WINNING TOUCHDOWN call!
3. If newState.gameStatus === 'LOST', describe the heartbreaking end of the game (turnover on downs or clock expired).
4. Otherwise, describe the play action and state whether they picked up a 1st down or are hurrying back to the line of scrimmage.

Return a JSON object with this exact structure:
{
  "commentary": "2-sentence vivid play description with announcer passion",
  "callIntensity": "LOW" | "MEDIUM" | "HIGH" | "TOUCHDOWN"
}`;

        const result = await model.generateContent(prompt);
        const text = result.response.text();
        const jsonRes = JSON.parse(text);

        if (jsonRes && jsonRes.commentary) {
          return NextResponse.json({
            success: true,
            commentary: jsonRes.commentary,
            callIntensity: jsonRes.callIntensity || (newState.gameStatus === 'WON' ? 'TOUCHDOWN' : 'MEDIUM'),
            source: 'gemini-ai',
          });
        }
      } catch (aiErr) {
        console.warn('Gemini API call failed, falling back to deterministic commentator:', aiErr);
      }
    }

    // High-quality deterministic fallback engine
    let intensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'TOUCHDOWN' = 'LOW';
    let commentaryText = '';

    if (newState.gameStatus === 'WON') {
      intensity = 'TOUCHDOWN';
      commentaryText = `TOUCHDOWN! ${quarterbackName} finds ${ballCarrierOrTarget} in the back of the end zone! THE DRIVE IS COMPLETE AND THE GAME IS WON! UNBELIEVABLE FINISH!`;
    } else if (newState.gameStatus === 'LOST') {
      intensity = 'HIGH';
      if (newState.down > 4) {
        commentaryText = `TURNOVER ON DOWNS! The ${defenseName} swarm ${ballCarrierOrTarget} short of the line to gain. The defense holds and secures the victory!`;
      } else {
        commentaryText = `TIME EXPIRES! The clock hits zero as the stadium erupts! The ${defenseName} turn back the final offensive surge!`;
      }
    } else if (yardsGained >= 20) {
      intensity = 'HIGH';
      commentaryText = `HUGE PLAY! ${quarterbackName} steps up under pressure and hits ${ballCarrierOrTarget} for a monster ${yardsGained}-yard gain! First down for the offense!`;
    } else if (yardsGained >= previousState.distance) {
      intensity = 'MEDIUM';
      commentaryText = `FIRST DOWN! ${ballCarrierOrTarget} pushes through contact for a ${yardsGained}-yard gain to keep the drive alive! Offense hurries back to the line!`;
    } else if (!isCompletion && playType === 'PASS') {
      intensity = 'LOW';
      commentaryText = `Incomplete! ${quarterbackName}'s pass intended for ${ballCarrierOrTarget} sails high under heavy heat from the ${defenseName}. Clock stops.`;
    } else if (yardsGained < 0) {
      intensity = 'MEDIUM';
      commentaryText = `STUFFED! The ${defenseName} blow up the blocking, tackling ${ballCarrierOrTarget} for a loss of ${Math.abs(yardsGained)} yards!`;
    } else {
      intensity = 'LOW';
      commentaryText = `${ballCarrierOrTarget} picks up ${yardsGained} yards before being forced out of bounds. Clock continues to tick down!`;
    }

    return NextResponse.json({
      success: true,
      commentary: commentaryText,
      callIntensity: intensity,
      source: 'deterministic-engine',
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Simulation error',
        commentary: 'Play concluded on the field.',
        callIntensity: 'LOW',
      },
      { status: 500 }
    );
  }
}
