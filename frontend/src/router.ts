/**
 * Tiny hash-based router — no router library.
 *
 * Routes:
 *   #/                              Welcome — the product entry screen
 *   #/welcome                       Welcome (explicit "Back to Welcome" target)
 *   #/workspace                     Workspace home (the existing application)
 *   #/projects                      Projects
 *   #/new                           New project
 *   #/project/:pid/separation       Stage 2 — Separation review (Human Gate 1)
 *   #/project/:pid/transcription    Stage 3 — Transcription
 *   #/project/:pid/score            Stage 4/5 — Score review (Human Gate 2)
 *   #/project/:pid/export           Stage 6 — Export
 *   #/settings                      Settings
 *   #/about                         About BeatScribe
 *
 * The workspace is reached from the welcome screen with "OPEN BEATSCRIBE", or
 * directly by URL — deep links and refresh keep working unchanged.
 */

import { useCallback, useEffect, useState } from 'react';

export type RouteName =
  | 'welcome'
  | 'workspace'
  | 'projects'
  | 'new'
  | 'separation'
  | 'transcription'
  | 'score'
  | 'export'
  | 'settings'
  | 'about'
  | 'notfound';

export interface Route {
  name: RouteName;
  projectId: string | null;
}

export function parseHash(hash: string): Route {
  const clean = hash.replace(/^#\/?/, '');
  const parts = clean.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) return { name: 'welcome', projectId: null };

  const [head, second, third] = parts;
  switch (head) {
    case 'welcome':
      return { name: 'welcome', projectId: null };
    case 'workspace':
      return { name: 'workspace', projectId: null };
    case 'projects':
      return { name: 'projects', projectId: null };
    case 'new':
      return { name: 'new', projectId: null };
    case 'settings':
      return { name: 'settings', projectId: null };
    case 'about':
      return { name: 'about', projectId: null };
    case 'project':
      if (second && third === 'separation')
        return { name: 'separation', projectId: second };
      if (second && third === 'transcription')
        return { name: 'transcription', projectId: second };
      if (second && third === 'score') return { name: 'score', projectId: second };
      if (second && third === 'export') return { name: 'export', projectId: second };
      if (second) return { name: 'separation', projectId: second };
      return { name: 'notfound', projectId: null };
    default:
      return { name: 'notfound', projectId: null };
  }
}

export function navigate(path: string): void {
  const target = path.startsWith('#') ? path : `#${path}`;
  if (window.location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = target;
  }
}

export function routeTo(name: RouteName, projectId?: string): string {
  switch (name) {
    case 'welcome':
      return '#/';
    case 'workspace':
      return '#/workspace';
    case 'projects':
      return '#/projects';
    case 'new':
      return '#/new';
    case 'settings':
      return '#/settings';
    case 'about':
      return '#/about';
    case 'separation':
      return `#/project/${projectId}/separation`;
    case 'transcription':
      return `#/project/${projectId}/transcription`;
    case 'score':
      return `#/project/${projectId}/score`;
    case 'export':
      return `#/project/${projectId}/export`;
    default:
      return '#/';
  }
}

export function useHashRoute(): { route: Route; navigate: (path: string) => void } {
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onChange = () => {
      setHash(window.location.hash);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const go = useCallback((path: string) => navigate(path), []);
  return { route: parseHash(hash), navigate: go };
}
