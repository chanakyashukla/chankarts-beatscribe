/**
 * Theme switcher — themes are applied with CSS custom properties only.
 * In both themes the score paper stays light: notation is always black on
 * paper for readability.
 */

import { THEME_DESCRIPTIONS, THEME_LABELS, useTheme } from '../../hooks/useTheme';
import type { ThemeId } from '../../hooks/useTheme';

const SWATCHES: Record<ThemeId, string[]> = {
  standard: ['#0a1122', '#16233d', '#22d3ee', '#8b5cf6', '#fbf9f3'],
  gold_on_black: ['#070605', '#1a160f', '#d8b24a', '#b98f2e', '#fbf8ef'],
};

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  const themes: ThemeId[] = ['standard', 'gold_on_black'];

  return (
    <div className="grid-2">
      {themes.map((id) => (
        <button
          key={id}
          type="button"
          className={`card theme-card${theme === id ? ' selected' : ''}`}
          style={{
            textAlign: 'left',
            cursor: 'pointer',
            borderColor: theme === id ? 'var(--accent)' : undefined,
          }}
          aria-pressed={theme === id}
          onClick={() => setTheme(id)}
        >
          <div className="row-between">
            <h3 style={{ margin: 0 }}>{THEME_LABELS[id]}</h3>
            {theme === id ? <span className="badge badge-accent">Active</span> : null}
          </div>
          <div className="theme-swatch" aria-hidden="true">
            {SWATCHES[id].map((color) => (
              <span key={color} style={{ background: color }} />
            ))}
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            {THEME_DESCRIPTIONS[id]}
          </p>
          <p className="tiny faint" style={{ margin: '0.55rem 0 0' }}>
            Score paper stays light in every theme — notation remains black on paper.
          </p>
        </button>
      ))}
    </div>
  );
}
