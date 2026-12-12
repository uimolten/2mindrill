import type { Metadata } from 'next';
import { Big_Shoulders_Display, Barlow, Barlow_Condensed } from 'next/font/google';
import './globals.css';

const display = Big_Shoulders_Display({ subsets: ['latin'], weight: ['700', '800', '900'], variable: '--font-display' });
const cond = Barlow_Condensed({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800', '900'],
  style: ['normal', 'italic'],
  variable: '--font-cond',
});
const body = Barlow({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-body' });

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
