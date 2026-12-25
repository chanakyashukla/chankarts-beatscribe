import { useCallback, useEffect, useState } from 'react';

export type ThemeId = 'standard' | 'gold_on_black';

export const THEME_LABELS: Record<ThemeId, string> = {
  standard: 'ChankArts Standard',
  gold_on_black: 'Gold on Black',
};

export const THEME_DESCRIPTIONS: Record<ThemeId, string> = {
  standard:
    'Dark charcoal-navy product UI with cyan and violet accents. The score area stays a light paper panel so the notation is readable.',
  gold_on_black:
    'Deep black with elegant gold typography and gold highlights. The score paper panel stays light — notation is always black on paper for readability.',
};

const STORAGE_KEY = 'chankarts-drums-theme';

function readStoredTheme(): ThemeId {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === 'standard' || value === 'gold_on_black') return value;
  } catch {
    /* storage unavailable — fall back to the default theme */
  }
  return 'standard';
}

export function useTheme(): {
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
} {
  const [theme, setThemeState] = useState<ThemeId>(readStoredTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const setTheme = useCallback((next: ThemeId) => setThemeState(next), []);
  return { theme, setTheme };
}
