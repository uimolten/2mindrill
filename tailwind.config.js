/** @type {import('tailwindcss').Config} */
// Tokens mirror the "Broadcast" variable collection in the Figma file.
module.exports = {
  content: ['./components/**/*.{js,ts,jsx,tsx,mdx}', './app/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['var(--font-display)', 'Impact', 'sans-serif'],
        cond: ['var(--font-cond)', 'Arial Narrow', 'sans-serif'],
        sans: ['var(--font-body)', 'system-ui', 'sans-serif'],
      },
      colors: {
        stands: { 950: '#03061A', 900: '#060B1F', 800: '#0A1230', 700: '#131D45', 600: '#1F2B5E' },
        turf: { 800: '#0F3D21', 700: '#14502B', 500: '#1E6B3A', 400: '#27834A' },
        pylon: { DEFAULT: '#FF6A13', dark: '#C94C05' },
        fd: '#FFD400', // first-down yellow: line to gain, key numbers
        los: '#2F80FF', // line of scrimmage blue
        def: '#E2213B', // the defense
        chalk: { DEFAULT: '#F2F0E6', dim: '#9AA3C7' },
        tier: { legend: '#B48CFF', gold: '#F5C542', silver: '#C9D1E0', bronze: '#C9814A' },
      },
      keyframes: {
        ticker: { from: { transform: 'translateX(0)' }, to: { transform: 'translateX(-50%)' } },
        'turf-roll': { from: { backgroundPosition: '0 0' }, to: { backgroundPosition: '0 160px' } },
        'beam-sway': { '0%,100%': { transform: 'rotate(var(--r)) scaleY(1)' }, '50%': { transform: 'rotate(calc(var(--r) + 3deg)) scaleY(1.04)' } },
        flicker: { '0%,19%,21%,23%,80%,100%': { opacity: 1 }, '20%,22%': { opacity: 0.35 } },
        shine: { from: { transform: 'translateX(-120%) skewX(-20deg)' }, to: { transform: 'translateX(220%) skewX(-20deg)' } },
      },
      animation: {
        ticker: 'ticker 40s linear infinite',
        'turf-roll': 'turf-roll 2.4s linear infinite',
        'beam-sway': 'beam-sway 7s ease-in-out infinite',
        flicker: 'flicker 4s linear infinite',
        shine: 'shine 3.2s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
