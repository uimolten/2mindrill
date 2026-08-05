/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-inter)', 'sans-serif'],
        display: ['var(--font-display)', 'sans-serif'],
        headline: ['var(--font-headline)', 'sans-serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
      colors: {
        stitch: {
          surface: '#0a192f',
          primary: '#fbbf24',
          secondary: '#3b82f6',
          neutral: '#020617',
          text: '#f8fafc',
        },
        field: {
          dark: '#06130b',
          grass: '#0d2818',
          line: '#1e4d2b',
          yard: '#22c55e',
          gold: '#eab308'
        },
        stadium: {
          950: '#090d16',
          900: '#0f172a',
          800: '#1e293b',
          700: '#334155'
        }
      },
      animation: {
        'pulse-glow': 'pulse-glow 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'field-pulse': 'field-pulse 1.5s ease-in-out infinite alternate',
      },
      keyframes: {
        'pulse-glow': {
          '0%, 100%': { opacity: '1', filter: 'drop-shadow(0 0 12px rgba(34, 197, 94, 0.6))' },
          '50%': { opacity: '0.7', filter: 'drop-shadow(0 0 4px rgba(34, 197, 94, 0.2))' },
        },
        'field-pulse': {
          '0%': { transform: 'scale(1)', opacity: '0.9' },
          '100%': { transform: 'scale(1.03)', opacity: '1' },
        }
      }
    },
  },
  plugins: [],
};
