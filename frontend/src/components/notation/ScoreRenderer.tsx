/**
 * ScoreRenderer — draws the backend's ScoreDocument with VexFlow 5.12.
 *
 * Rules:
 *  - The ScoreDocument is the ONLY source of musical truth. Every `type`,
 *    `dots`, `beam`, `start_quarters` and `duration_quarters` value below is
 *    drawn exactly as the backend sent it.
 *  - Every drawn note carries its `event_id`; clicking a note selects the
 *    underlying DrumEvent for review/correction.
 *  - Confidence markers, provenance markers and measure highlight are HTML
 *    overlays, so the engraved notation itself stays black on paper.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import {
  Articulation,
  Beam,
  Formatter,
  Renderer,
  Stave,
  StaveNote,
  StaveTie,
  Stem,
  Voice,
} from 'vexflow';

import type {
  Instrument,
  NotationItem,
  ScoreDocument,
  ScoreMeasure,
} from '../../types/contract';
import {
  confidenceLevel,
  durationCode,
  gridStepQuarters,
  instrumentLabel,
  legendEntryForPosition,
  noteheadSuffix,
  staffPositionFromY,
  staffPositionToKey,
  timestampForSlot,
} from './notationMapping';

/* ------------------------------------------------------------------ *
 * Local layout types (SVG geometry only — no music theory)
 * ------------------------------------------------------------------ */

interface HitBox {
  eventId: string;
  measure: number;
  x: number;
  y: number;
  item: NotationItem;
}

interface MeasureGeometry {
  number: number;
  x: number;
  width: number;
  topY: number;
  height: number;
  noteStartX: number;
  noteEndX: number;
  bottomLineY: number;
  spacing: number;
}

interface RowLayout {
  rowIndex: number;
  measures: MeasureGeometry[];
  hits: HitBox[];
}

export interface AddHitInput {
  measureNumber: number;
  staffPosition: string;
  instrument: Instrument;
  notationPosition: number;
  timestampSeconds: number;
}

export interface ScoreRendererProps {
  score: ScoreDocument;
  selectedEventId: string | null;
  onSelectEvent: (eventId: string | null) => void;
  addMode: boolean;
  addInstrument: Instrument;
  onAddHit: (input: AddHitInput) => void;
  showConfidence: boolean;
  /** measure currently under the playhead (from event timestamps) */
  currentMeasure: number | null;
  currentEventId: string | null;
  measuresPerRow: number;
}

/* ------------------------------------------------------------------ *
 * VexFlow note construction
 * ------------------------------------------------------------------ */

const BEAMABLE_TYPES = new Set(['eighth', '16th', '32nd']);

interface DrawEntry {
  note: StaveNote;
  item: NotationItem;
  side: 'up' | 'down';
}

function createStaveNote(item: NotationItem, side: 'up' | 'down'): StaveNote {
  const isRest = item.kind === 'rest';
  const key =
    staffPositionToKey(item.staff_position) + (isRest ? '' : noteheadSuffix(item.notehead));
  const duration = durationCode(item.type) + (isRest ? 'r' : '');

  const note = new StaveNote({
    keys: [key],
    duration,
    dots: item.dots,
    clef: 'percussion',
    stemDirection: side === 'up' ? Stem.UP : Stem.DOWN,
  });

  if (item.accent && !isRest) {
    note.addModifier(new Articulation('a>'), 0);
  }
  return note;
}

function drawBeams(entries: DrawEntry[]): Beam[] {
  const beams: Beam[] = [];
  let group: DrawEntry[] = [];

  const flush = () => {
    if (group.length >= 2 && group.every((e) => BEAMABLE_TYPES.has(e.item.type))) {
      try {
        const beam = new Beam(group.map((e) => e.note));
        const breaks: number[] = [];
        group.forEach((e, idx) => {
          if (idx > 0 && e.item.beam?.level2 === 'begin') breaks.push(idx);
        });
        if (breaks.length > 0) beam.breakSecondaryAt(breaks);
        beams.push(beam);
      } catch {
        /* never let a beaming quirk break the page — the notes stay visible */
      }
    }
    group = [];
  };

  for (const entry of entries) {
    const level1 = entry.item.beam?.level1 ?? null;
    if (level1 === 'begin') {
      flush();
      group.push(entry);
    } else if ((level1 === 'continue' || level1 === 'end') && group.length > 0) {
      group.push(entry);
      if (level1 === 'end') flush();
    } else {
      flush();
    }
  }
  flush();
  return beams;
}

/* ------------------------------------------------------------------ *
 * One row of measures → one SVG
 * ------------------------------------------------------------------ */

const ROW_HEIGHT = 152;
const STAVE_TOP_Y = 62;
const STAVE_HEIGHT = 40;

function drawRow(
  container: HTMLDivElement,
  measures: ScoreMeasure[],
  score: ScoreDocument,
  width: number,
  rowIndex: number,
): RowLayout {
  container.innerHTML = '';
  const renderer = new Renderer(container, Renderer.Backends.SVG);
  renderer.resize(width, ROW_HEIGHT);
  const ctx = renderer.getContext();

  const leftPad = 2;
  const measureWidth = (width - leftPad * 2) / Math.max(1, measures.length);
  const layout: RowLayout = { rowIndex, measures: [], hits: [] };
  const measureEntries: DrawEntry[][] = [];

  /* ---- staves + geometry ---- */
  const staves: Stave[] = [];
  for (let i = 0; i < measures.length; i += 1) {
    const measure = measures[i];
    const x = leftPad + i * measureWidth;
    const stave = new Stave(x, STAVE_TOP_Y, measureWidth);
    if (i === 0) {
      stave.addClef('percussion');
      stave.addTimeSignature(
        `${score.time_signature.numerator}/${score.time_signature.denominator}`,
      );
    }
    stave.setContext(ctx);
    stave.draw();
    staves.push(stave);

    layout.measures.push({
      number: measure.number,
      x,
      width: measureWidth,
      topY: STAVE_TOP_Y,
      height: STAVE_HEIGHT,
      noteStartX: stave.getNoteStartX(),
      noteEndX: stave.getNoteEndX(),
      bottomLineY: stave.getBottomLineY(),
      spacing: stave.getSpacingBetweenLines(),
    });
  }

  /* ---- voices, notes, beams ---- */
  for (let i = 0; i < measures.length; i += 1) {
    const measure = measures[i];
    const stave = staves[i];
    const entries: DrawEntry[] = [];
    const entriesBySide: Record<'up' | 'down', DrawEntry[]> = { up: [], down: [] };
    const voices: Voice[] = [];

    for (const side of ['up', 'down'] as const) {
      const items = measure.voices[side];
      if (items.length === 0) continue;
      const notes = items.map((item) => createStaveNote(item, side));
      const voice = new Voice({
        numBeats: score.time_signature.numerator,
        beatValue: score.time_signature.denominator,
      }).setMode(Voice.Mode.SOFT);
      voice.addTickables(notes);
      voices.push(voice);
      items.forEach((item, index) => {
        const entry: DrawEntry = { note: notes[index], item, side };
        entries.push(entry);
        entriesBySide[side].push(entry);
      });
    }

    if (voices.length > 0) {
      const usable = stave.getNoteEndX() - stave.getNoteStartX() - Stave.defaultPadding;
      const formatter = new Formatter();
      formatter.joinVoices(voices);
      formatter.format(voices, usable, { stave, context: ctx });
      for (const voice of voices) voice.draw(ctx, stave);

      for (const side of ['up', 'down'] as const) {
        const beams = drawBeams(entriesBySide[side]);
        for (const beam of beams) {
          beam.setContext(ctx);
          beam.draw();
        }
      }
    }

    measureEntries.push(entries);

    /* ---- hit boxes (1:1 with DrumEvents) ---- */
    for (const entry of entries) {
      if (entry.item.kind === 'rest' || !entry.item.event_id) continue;
      const x = entry.note.getAbsoluteX();
      const ys = entry.note.getYs();
      const y = ys.length > 0 ? ys[0] : STAVE_TOP_Y + 20;
      layout.hits.push({
        eventId: entry.item.event_id,
        measure: measure.number,
        x,
        y,
        item: entry.item,
      });
    }
  }

  /* ---- ties (same row only) ---- */
  for (let i = 0; i < measureEntries.length; i += 1) {
    for (const entry of measureEntries[i]) {
      if (!entry.item.tie_forward || entry.item.kind === 'rest') continue;
      let target: DrawEntry | null = null;
      for (let j = i + 1; j < measureEntries.length && !target; j += 1) {
        target =
          measureEntries[j].find(
            (candidate) =>
              candidate.item.kind !== 'rest' &&
              candidate.item.instrument === entry.item.instrument,
          ) ?? null;
      }
      if (!target) continue;
      try {
        const tie = new StaveTie({
          firstNote: entry.note,
          lastNote: target.note,
          firstIndexes: [0],
          lastIndexes: [0],
        });
        tie.setContext(ctx);
        tie.draw();
      } catch {
        /* tie drawing is cosmetic — never block the score */
      }
    }
  }

  /* ---- measure numbers + tempo marking ---- */
  ctx.setFont('Arial', 11);
  ctx.setFillStyle('#5c6470');
  for (const geom of layout.measures) {
    ctx.fillText(String(geom.number), geom.x + 8, geom.topY - 8);
    const measure = measures.find((m) => m.number === geom.number);
    if (measure?.is_pickup) {
      ctx.setFont('Arial', 8);
      ctx.fillText('pickup', geom.x + 8, geom.topY + STAVE_HEIGHT + 18);
      ctx.setFont('Arial', 11);
    }
  }

  if (rowIndex === 0) {
    ctx.setFont('Arial', 12);
    ctx.setFillStyle('#12161c');
    ctx.fillText(
      `\u2669 = ${score.tempo_bpm}`,
      leftPad + measureWidth * 0.55,
      STAVE_TOP_Y - 26,
    );
    ctx.setFont('Arial', 11);
    ctx.setFillStyle('#5c6470');
  }

  return layout;
}

/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */

export function ScoreRenderer({
  score,
  selectedEventId,
  onSelectEvent,
  addMode,
  addInstrument,
  onAddHit,
  showConfidence,
  currentMeasure,
  currentEventId,
  measuresPerRow,
}: ScoreRendererProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const hostRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [width, setWidth] = useState(920);
  const [layout, setLayout] = useState<RowLayout[]>([]);

  const rows = useMemo(() => {
    const result: ScoreMeasure[][] = [];
    for (let i = 0; i < score.measures.length; i += measuresPerRow) {
      result.push(score.measures.slice(i, i + measuresPerRow));
    }
    return result;
  }, [score.measures, measuresPerRow]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWidth(Math.max(700, el.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const next: RowLayout[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const host = hostRefs.current[i];
      if (!host) continue;
      next.push(drawRow(host, rows[i], score, width, i));
    }
    setLayout(next);
  }, [rows, score, width]);

  const handleRowClick = (rowIndex: number) => (e: ReactMouseEvent<HTMLDivElement>) => {
    const row = layout[rowIndex];
    if (!row) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (!addMode) {
      onSelectEvent(null);
      return;
    }

    const geom =
      row.measures.find((m) => x >= m.x && x <= m.x + m.width) ?? null;
    if (!geom) return;

    const staffPosition = staffPositionFromY(y, geom.bottomLineY, geom.spacing);
    const measureIndex = score.measures.findIndex((m) => m.number === geom.number);
    const measure = score.measures[measureIndex];
    if (!measure) return;
    const nextMeasure = score.measures[measureIndex + 1] ?? null;

    const measureLengthQuarters =
      (4 * score.time_signature.numerator) / score.time_signature.denominator;
    const step = gridStepQuarters(score.quantise_grid);
    const slotCount = Math.max(1, Math.round(measureLengthQuarters / step));
    const frac = Math.min(
      1,
      Math.max(0, (x - geom.noteStartX) / Math.max(1, geom.noteEndX - geom.noteStartX)),
    );
    const slot = Math.min(slotCount, Math.max(0, Math.round(frac * slotCount)));
    const notationPosition = Number((slot * step).toFixed(4));

    const legendEntry = staffPosition
      ? legendEntryForPosition(score.legend, staffPosition)
      : null;

    onAddHit({
      measureNumber: geom.number,
      staffPosition: staffPosition ?? legendEntry?.staff_position ?? 'C5',
      instrument: legendEntry ? legendEntry.instrument : addInstrument,
      notationPosition,
      timestampSeconds: timestampForSlot({
        measureStartSeconds: measure.start_seconds,
        nextMeasureStartSeconds: nextMeasure ? nextMeasure.start_seconds : null,
        notationPosition,
        measureLengthQuarters,
        tempoBpm: score.tempo_bpm,
      }),
    });
  };

  return (
    <div className="score-renderer" ref={wrapRef}>
      {rows.map((rowMeasures, rowIndex) => (
        <div
          key={rowIndex}
          className="score-row"
          onClick={handleRowClick(rowIndex)}
          style={addMode ? { cursor: 'crosshair' } : undefined}
          role={addMode ? 'button' : undefined}
          aria-label={
            addMode
              ? `Add a hit in row ${rowIndex + 1}: click a staff position inside a measure`
              : undefined
          }
        >
          <div
            className="score-row-host"
            style={{ height: `${ROW_HEIGHT}px` }}
            ref={(el) => {
              hostRefs.current[rowIndex] = el;
            }}
          />

          {rowMeasures.map((measure) => {
            const geom = layout[rowIndex]?.measures.find(
              (m) => m.number === measure.number,
            );
            if (!geom) return null;
            return (
              <div key={`anchor-${measure.number}`}>
                <div
                  id={`measure-${measure.number}`}
                  style={{
                    position: 'absolute',
                    left: geom.x,
                    top: geom.topY,
                    width: geom.width,
                    height: geom.height,
                  }}
                  aria-hidden="true"
                />
                {measure.number === currentMeasure ? (
                  <div
                    className="score-measure-highlight"
                    style={{
                      left: geom.x + 3,
                      top: geom.topY - 12,
                      width: geom.width - 6,
                      height: geom.height + 24,
                    }}
                    aria-hidden="true"
                  />
                ) : null}
                {measure.uncertain ? (
                  <div
                    className="score-marker subtle"
                    style={{
                      left: geom.x + 20,
                      top: geom.topY - 12,
                      transform: 'none',
                    }}
                    title="This measure contains hits that need review"
                    aria-hidden="true"
                  />
                ) : null}
              </div>
            );
          })}

          {(layout[rowIndex]?.hits ?? []).map((hit) => {
            const level = confidenceLevel(hit.item.confidence);
            const edited = hit.item.source === 'human';
            return (
              <div key={`${hit.eventId}-box`}>
                {showConfidence && level !== 'normal' ? (
                  <div
                    className={`score-marker ${level}`}
                    style={{ left: hit.x - 9, top: hit.y - 14 }}
                    aria-hidden="true"
                  />
                ) : null}
                {edited ? (
                  <div
                    className="score-marker edited"
                    style={{ left: hit.x + 9, top: hit.y - 14 }}
                    title="Human-edited hit"
                    aria-hidden="true"
                  />
                ) : null}
                <button
                  type="button"
                  className={`score-hit${hit.eventId === selectedEventId ? ' selected' : ''}${
                    hit.eventId === currentEventId ? ' playing' : ''
                  }`}
                  style={{ left: hit.x, top: hit.y }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectEvent(hit.eventId);
                  }}
                  aria-label={`Measure ${hit.measure}, ${instrumentLabel(
                    hit.item.instrument,
                  )}, ${hit.item.type} note${hit.item.dots > 0 ? ', dotted' : ''}, confidence ${Math.round(
                    hit.item.confidence * 100,
                  )} percent, ${hit.item.source === 'human' ? 'human edited' : 'AI generated'}, status ${String(hit.item.review_status ?? 'auto').replace('_', ' ')}`}
                />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
