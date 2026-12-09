'use client';

import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export type Theme = 'dark' | 'light';
const BAR: Record<Theme, string> = { dark: '#0f1729', light: '#ffffff' };

/** Light is the default; the choice is kept for a year in a cookie, so the page is drawn right from the first byte. */
export function setTheme(t: Theme) {
  document.documentElement.classList.toggle('dark', t === 'dark');
  document.cookie = `theme=${t}; path=/; max-age=31536000; samesite=lax`;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[t]);
}

function useTheme(): [Theme, () => void] {
  const [theme, set] = useState<Theme>('light');
  useEffect(() => set(document.documentElement.classList.contains('dark') ? 'dark' : 'light'), []);
  return [
    theme,
    () => {
      const next = theme === 'dark' ? 'light' : 'dark';
      setTheme(next);
      set(next);
    },
  ];
}

/** Round sun / moon button for the header. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, toggle] = useTheme();
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={dark ? 'Light mode' : 'Dark mode'}
      className={`place-items-center rounded-full text-ink ring-1 ring-line transition hover:bg-surface size-8 sm:size-9 ${className || 'grid'}`}
    >
      {dark ? <Sun className="size-4.5 text-amber-400" aria-hidden /> : <Moon className="size-4.5 text-brand-600" aria-hidden />}
    </button>
  );
}

/** "Dark mode" on/off switch for the menu. */
export function ThemeSwitch() {
  const [theme, toggle] = useTheme();
  const dark = theme === 'dark';
  return (
    <button type="button" role="switch" aria-checked={dark} onClick={toggle} className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-semibold text-ink hover:bg-surface">
      <span className="flex items-center gap-2">
        <Moon className="size-4 text-brand-600" aria-hidden /> Dark mode
      </span>
      <span className={`relative h-6 w-11 rounded-full transition-colors ${dark ? 'bg-brand-600' : 'bg-gray-300'}`} aria-hidden>
        <span className={`absolute top-0.5 size-5 rounded-full bg-[#fff] shadow transition-all ${dark ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
    </button>
  );
}
