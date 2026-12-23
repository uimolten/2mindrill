import type { DefenderPos, PlayHow } from '@/types/game';

/** Words for how a play ended, shared by the banner, the booth and the AI commentary. */

const DEFENDER: Record<DefenderPos, string> = { DE: 'defensive end', DT: 'defensive tackle', LB: 'linebacker', CB: 'cornerback', S: 'safety' };

/** "a cornerback"; pass 'A' to start a sentence. */
export const defender = (by: DefenderPos | undefined, article: 'a' | 'A') => `${article} ${by ? DEFENDER[by] : 'defender'}`;

const MISS_TITLE: Partial<Record<PlayHow, string>> = {
  batted: 'Batted down',
  tipped: 'Swatted',
  broken_up: 'Broken up',
  dropped: 'Dropped',
  overthrown: 'Overthrown',
  underthrown: 'Underthrown',
  wide: 'Off target',
  out_of_bounds: 'Out of bounds',
  out_of_reach: 'Just out of reach',
};

/** Banner headline for a pass that wasn't caught. */
export const missTitle = (how?: PlayHow) => (how && MISS_TITLE[how]) || 'Incomplete';

/** One sentence on why the pass wasn't caught. */
export function missText({ how, by }: { how?: PlayHow; by?: DefenderPos }, qb: string, who: string): string {
  switch (how) {
    case 'batted':
      return `${defender(by, 'A')} gets a hand up and bats ${qb}'s pass down at the line.`;
    case 'tipped':
      return `${defender(by, 'A')} reaches into the lane and swats away ${qb}'s pass for ${who}.`;
    case 'broken_up':
      return `${qb} goes to ${who}, but ${defender(by, 'a')} breaks it up.`;
    case 'dropped':
      return `${qb} puts it right on ${who}, and it's dropped!`;
    case 'overthrown':
      return `${qb} overthrows ${who}.`;
    case 'underthrown':
      return `${qb}'s pass for ${who} comes up short.`;
    case 'wide':
      return `${qb} misses wide of ${who}.`;
    case 'out_of_bounds':
      return `${qb}'s pass for ${who} sails out of bounds.`;
    case 'out_of_reach':
      return `${who} stretches for it, but ${qb}'s pass is just out of reach.`;
    default:
      return `${qb}'s pass lands with no receiver near it.`;
  }
}

/** Follow-up sentence on a gain: tackles broken on the way. */
export const extraText = ({ brokenTackles }: { brokenTackles?: number }) =>
  brokenTackles ? ` He breaks ${brokenTackles === 1 ? 'a tackle' : `${brokenTackles} tackles`} along the way.` : '';
