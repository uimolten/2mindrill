import Link from 'next/link';

export function Wordmark({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="group inline-flex items-baseline gap-1.5 slant" aria-label="2:00 Drill home">
      <span className="type-display text-3xl text-fd transition-colors group-hover:text-pylon">2:00</span>
      <span className="type-display text-3xl text-chalk">Drill</span>
    </Link>
  );
}
