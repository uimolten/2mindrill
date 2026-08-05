import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '2-Minute Drill | AI-Powered NFL Football Strategy Game',
  description: 'Draft your dream 5-man skill group and execute a high-stakes 2-minute drill against historical defenses with real stats and AI play-by-play commentary.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stadium-950 text-slate-100 selection:bg-emerald-500 selection:text-stadium-950">
        {children}
      </body>
    </html>
  );
}
