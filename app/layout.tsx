import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';

// Self-hosted from @fontsource so builds never depend on fetching Google Fonts
const display = localFont({
  src: [
    { path: '../node_modules/@fontsource/big-shoulders-display/files/big-shoulders-display-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: '../node_modules/@fontsource/big-shoulders-display/files/big-shoulders-display-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { path: '../node_modules/@fontsource/big-shoulders-display/files/big-shoulders-display-latin-900-normal.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--font-display',
  display: 'swap',
});
const cond = localFont({
  src: [
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-500-italic.woff2', weight: '500', style: 'italic' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-italic.woff2', weight: '600', style: 'italic' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-italic.woff2', weight: '700', style: 'italic' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-italic.woff2', weight: '800', style: 'italic' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-900-normal.woff2', weight: '900', style: 'normal' },
    { path: '../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-900-italic.woff2', weight: '900', style: 'italic' },
  ],
  variable: '--font-cond',
  display: 'swap',
});
const body = localFont({
  src: [
    { path: '../node_modules/@fontsource/barlow/files/barlow-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../node_modules/@fontsource/barlow/files/barlow-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: '../node_modules/@fontsource/barlow/files/barlow-latin-600-normal.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-body',
  display: 'swap',
});

export const metadata: Metadata = {
  title: '2:00 Drill | Football strategy game',
  description:
    'Draft a five-man offense from 3,863 real NFL player-seasons and drive 75 yards in two minutes against a legendary defense.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${cond.variable} ${body.variable}`}>
      <body className="min-h-screen bg-stands-900 font-sans text-chalk antialiased">{children}</body>
    </html>
  );
}
