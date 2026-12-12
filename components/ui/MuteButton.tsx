'use client';

import { Volume2, VolumeX } from 'lucide-react';
import { setMuted, useMuted } from '@/lib/sound';

export function MuteButton({ className = '' }: { className?: string }) {
  const muted = useMuted();
  return (
    <button
      type="button"
      onClick={() => setMuted(!muted)}
      className={`plate-sm grid h-10 w-10 place-items-center bg-stands-700 text-chalk transition-colors hover:bg-stands-600 ${className}`}
      aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
      aria-pressed={!muted}
    >
      {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
    </button>
  );
}
