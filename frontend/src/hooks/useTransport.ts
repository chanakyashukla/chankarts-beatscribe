import { useCallback, useEffect, useRef, useState } from 'react';

export interface TransportSource {
  id: string;
  url: string;
  label: string;
}

export interface LoopState {
  enabled: boolean;
  in: number;
  out: number;
}

export interface TransportApi {
  sources: TransportSource[];
  currentId: string | null;
  select: (id: string) => void;
  playing: boolean;
  position: number;
  duration: number;
  volume: number;
  rate: number;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (seconds: number) => void;
  setVolume: (value: number) => void;
  setRate: (value: number) => void;
  loop: LoopState | null;
  setLoopIn: () => void;
  setLoopOut: () => void;
  setLoopRange: (inSeconds: number, outSeconds: number) => void;
  setLoopEnabled: (enabled: boolean) => void;
  clearLoop: () => void;
}

/**
 * One shared transport clock over N HTMLAudioElements.
 *
 * Used for:
 *  - Separation review: original song vs. AI drum stem, one position, two
 *    players — switching sources keeps the exact playback position
 *    ("comparison should remain synchronised").
 *  - Score review: single player with playback-rate control and bar looping.
 */
export function useTransport(sources: TransportSource[]): TransportApi {
  const [currentId, setCurrentId] = useState<string | null>(
    sources.length > 0 ? sources[0].id : null,
  );
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [rate, setRateState] = useState(1);
  const [loop, setLoop] = useState<LoopState | null>(null);

  const elementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const rafRef = useRef<number | null>(null);
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const stateRef = useRef({ currentId, playing, loop, rate, volume });
  stateRef.current = { currentId, playing, loop, rate, volume };

  /* ---- element lifecycle --------------------------------------- */
  useEffect(() => {
    const map = elementsRef.current;
    const wanted = new Set(sources.map((s) => s.id));

    for (const source of sources) {
      let el = map.get(source.id);
      if (!el) {
        el = new Audio();
        el.preload = 'auto';
        map.set(source.id, el);
      }
      if (el.getAttribute('data-src') !== source.url) {
        el.src = source.url;
        el.setAttribute('data-src', source.url);
      }
    }
    for (const [id, el] of Array.from(map.entries())) {
      if (!wanted.has(id)) {
        el.pause();
        map.delete(id);
      }
    }
    if (sources.length > 0 && !wanted.has(stateRef.current.currentId ?? '')) {
      setCurrentId(sources[0].id);
    }
  }, [sources]);

  const currentElement = useCallback((): HTMLAudioElement | null => {
    const id = stateRef.current.currentId;
    if (!id) return null;
    return elementsRef.current.get(id) ?? null;
  }, []);

  /* ---- metadata + rAF clock ------------------------------------ */
  useEffect(() => {
    const map = elementsRef.current;

    const onLoadedMetadata = (id: string) => () => {
      const el = map.get(id);
      if (!el) return;
      if (id === stateRef.current.currentId && Number.isFinite(el.duration)) {
        setDuration(el.duration);
      }
    };
    const onEnded = (id: string) => () => {
      if (id === stateRef.current.currentId) {
        setPlaying(false);
        const el = map.get(id);
        if (el) setPosition(el.duration || 0);
      }
    };

    const listeners: Array<[string, HTMLAudioElement, string, EventListener]> = [];
    for (const [id, el] of Array.from(map.entries())) {
      const meta = onLoadedMetadata(id);
      const ended = onEnded(id);
      el.addEventListener('loadedmetadata', meta);
      el.addEventListener('ended', ended);
      listeners.push([id, el, 'loadedmetadata', meta]);
      listeners.push([id, el, 'ended', ended]);
      if (id === stateRef.current.currentId && Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
    }
    return () => {
      for (const [, el, type, fn] of listeners) el.removeEventListener(type, fn);
    };
  }, [sources]);

  useEffect(() => {
    const tick = () => {
      const el = currentElement();
      if (el) {
        const { loop: loopState } = stateRef.current;
        if (loopState && loopState.enabled && loopState.out > loopState.in) {
          if (el.currentTime >= loopState.out || el.currentTime < loopState.in - 0.05) {
            el.currentTime = loopState.in;
          }
        }
        setPosition(el.currentTime);
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    if (playing) {
      rafRef.current = window.requestAnimationFrame(tick);
    }
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, currentElement]);

  /* ---- transport controls ------------------------------------- */
  const pause = useCallback(() => {
    for (const el of elementsRef.current.values()) el.pause();
    setPlaying(false);
  }, []);

  const play = useCallback(() => {
    const el = currentElement();
    if (!el) return;
    for (const other of elementsRef.current.values()) {
      if (other !== el) other.pause();
    }
    el.volume = stateRef.current.volume;
    el.playbackRate = stateRef.current.rate;
    void el.play().catch(() => {
      /* autoplay blocked or source missing — surface via UI state */
      setPlaying(false);
    });
    setPlaying(true);
  }, [currentElement]);

  const toggle = useCallback(() => {
    if (stateRef.current.playing) pause();
    else play();
  }, [pause, play]);

  const seek = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, seconds);
      for (const el of elementsRef.current.values()) {
        if (Number.isFinite(el.duration)) {
          el.currentTime = Math.min(clamped, el.duration || clamped);
        } else {
          el.currentTime = clamped;
        }
      }
      setPosition(clamped);
    },
    [],
  );

  const select = useCallback(
    (id: string) => {
      const previous = currentElement();
      const wasPlaying = stateRef.current.playing;
      const at = previous ? previous.currentTime : stateRef.current.loop?.in ?? 0;
      if (previous) previous.pause();
      setCurrentId(id);
      const next = elementsRef.current.get(id) ?? null;
      if (next) {
        const target = Number.isFinite(next.duration) && next.duration > 0
          ? Math.min(at, next.duration)
          : at;
        next.currentTime = target;
        next.volume = stateRef.current.volume;
        next.playbackRate = stateRef.current.rate;
        if (wasPlaying) {
          void next.play().catch(() => setPlaying(false));
        }
      }
      setPosition(at);
    },
    [currentElement],
  );

  const setVolume = useCallback((value: number) => {
    const v = Math.min(1, Math.max(0, value));
    setVolumeState(v);
    for (const el of elementsRef.current.values()) el.volume = v;
  }, []);

  const setRate = useCallback((value: number) => {
    const r = Math.min(2, Math.max(0.25, value));
    setRateState(r);
    for (const el of elementsRef.current.values()) el.playbackRate = r;
  }, []);

  const setLoopIn = useCallback(() => {
    const el = currentElement();
    const at = el ? el.currentTime : 0;
    setLoop((prev) => ({
      enabled: true,
      in: at,
      out: prev && prev.out > at ? prev.out : at + 4,
    }));
  }, [currentElement]);

  const setLoopOut = useCallback(() => {
    const el = currentElement();
    const at = el ? el.currentTime : 0;
    setLoop((prev) => ({
      enabled: true,
      in: prev && prev.in < at ? prev.in : Math.max(0, at - 4),
      out: at,
    }));
  }, [currentElement]);

  const setLoopRange = useCallback((inSeconds: number, outSeconds: number) => {
    setLoop({
      enabled: true,
      in: Math.max(0, Math.min(inSeconds, outSeconds)),
      out: Math.max(inSeconds, outSeconds),
    });
  }, []);

  const setLoopEnabled = useCallback((enabled: boolean) => {
    setLoop((prev) => (prev ? { ...prev, enabled } : prev));
  }, []);

  const clearLoop = useCallback(() => setLoop(null), []);

  return {
    sources,
    currentId,
    select,
    playing,
    position,
    duration,
    volume,
    rate,
    play,
    pause,
    toggle,
    seek,
    setVolume,
    setRate,
    loop,
    setLoopIn,
    setLoopOut,
    setLoopRange,
    setLoopEnabled,
    clearLoop,
  };
}
