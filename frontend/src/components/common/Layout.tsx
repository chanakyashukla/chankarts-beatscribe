import type { ReactNode } from 'react';

import { isBackendConfigured } from '../../services/api';
import { Banner } from './Feedback';
import { useTheme } from '../../hooks/useTheme';
import { routeTo } from '../../router';
import type { Route } from '../../router';

/* ---------------------------------------------------------------- layout */

/**
 * Brand hierarchy (locked):
 *   ChankArts                 — parent brand
 *   ChankArts Digital Labs    — subsidiary that develops the software
 *   BeatScribe                — the product
 *
 * BeatScribe is the prominent identity; Digital Labs appears only as the
 * developing subsidiary, never as the parent brand.
 */
export function AppShell({ route, children }: { route: Route; children: ReactNode }) {
  const { theme, setTheme } = useTheme();

  const navItems: { label: string; href: string; match: string[] }[] = [
    { label: 'Home', href: routeTo('workspace'), match: ['workspace'] },
    { label: 'Projects', href: routeTo('projects'), match: ['projects'] },
    { label: 'New Project', href: routeTo('new'), match: ['new'] },
    { label: 'Settings', href: routeTo('settings'), match: ['settings'] },
    { label: 'About', href: routeTo('about'), match: ['about'] },
  ];

  return (
    <div className="app-shell">
      <header className="app-header">
        <a className="brand" href={routeTo('workspace')} aria-label="BeatScribe workspace home">
          <span className="brand-mark">ChankArts</span>
          <span className="brand-name">
            Beat<span className="accent">Scribe</span>
          </span>
        </a>
        <nav className="app-nav" aria-label="Main">
          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className={item.match.includes(route.name) ? 'active' : undefined}
              aria-current={item.match.includes(route.name) ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setTheme(theme === 'standard' ? 'gold_on_black' : 'standard')}
            aria-label="Switch theme"
            title="Switch theme"
          >
            {theme === 'standard' ? '◐ Gold' : '◑ Standard'}
          </button>
          <a
            className="btn btn-ghost btn-sm"
            href="https://chankarts.com/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Back to the ChankArts website"
          >
            ← Back to ChankArts
          </a>
        </nav>
      </header>

      <main className="app-main">
        {!isBackendConfigured && (
          <div className="backend-notice">
            <Banner tone="info" title="Preview build — processing backend not connected.">
              {' '}
              This is the BeatScribe interface hosted on the ChankArts website. Audio separation
              and transcription run in the BeatScribe Python backend (FastAPI, Demucs v4, ADTOF),
              which a static site cannot execute — so nothing here claims to process audio. To
              analyse a recording, run BeatScribe locally or point <code>VITE_API_BASE_URL</code>{' '}
              at a deployed backend.
            </Banner>
          </div>
        )}
        {children}
      </main>

      <footer className="app-footer">
        <div className="tagline">From audio to notation.</div>
        <div className="footer-meta">
          <span>A ChankArts product</span>
          <span aria-hidden="true"> · </span>
          <span>Developed by ChankArts Digital Labs</span>
          <span aria-hidden="true"> · </span>
          <span>© 2026 Chanakya Shukla</span>
        </div>
        <div className="footer-links">
          <a href={routeTo('welcome')}>Back to Welcome</a>
          <span aria-hidden="true"> · </span>
          <a href="https://chankarts.com/" target="_blank" rel="noopener noreferrer">
            chankarts.com
          </a>
        </div>
      </footer>
    </div>
  );
}

/* ---------------------------------------------------------------- page header */

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="page-header">
      {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
      <h1>{title}</h1>
      {subtitle ? <p className="subtitle">{subtitle}</p> : null}
      {actions ? <div className="row" style={{ marginTop: '0.95rem' }}>{actions}</div> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- form fields */

export function TextField({
  id,
  label,
  value,
  onChange,
  placeholder,
  hint,
  disabled,
  type = 'text',
  min,
  max,
  step,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: ReactNode;
  disabled?: boolean;
  type?: 'text' | 'number';
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        type={type}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  hint,
  disabled,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="select"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function CheckboxRow({
  id,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="checkbox-row" htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="label-text">
        {label}
        {hint ? <span className="hint">{hint}</span> : null}
      </span>
    </label>
  );
}

export function RadioCard({
  id,
  name,
  title,
  desc,
  selected,
  onSelect,
  disabled,
}: {
  id: string;
  name: string;
  title: ReactNode;
  desc?: ReactNode;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <label className={`radio-card${selected ? ' selected' : ''}`} htmlFor={id}>
      <input
        id={id}
        type="radio"
        name={name}
        checked={selected}
        disabled={disabled}
        onChange={onSelect}
      />
      <span>
        <span className="title">{title}</span>
        {desc ? <div className="desc">{desc}</div> : null}
      </span>
    </label>
  );
}
