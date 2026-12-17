/**
 * Test fixtures (the fixed ?fixture=drive draft, ?seed=N, the capture hooks) are on in
 * development and off in production builds, unless a profiling build opts in with
 * NEXT_PUBLIC_FIXTURES=1 at build time. Deploys never set it.
 */
export const fixturesEnabled = process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_FIXTURES === '1';
