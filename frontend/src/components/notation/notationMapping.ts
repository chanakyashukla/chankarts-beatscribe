/**
 * Pure mapping helpers between contract values and VexFlow values.
 *
 * IMPORTANT: these are *translation* helpers only. All musical values
 * (positions, note types, beaming) arrive from the backend in the
 * ScoreDocument — the frontend never derives them.
 */

import type {
  Instrument,
  LegendItem,
  Notehead,
  NotationType,
} from '../../types/contract';

/** Staff-position strings ("D4".."A5") → VexFlow key ("f/4"). */
export function staffPositionToKey(position: string): string {
  const match = /^([A-Ga-g])([#b]?)(\d+)$/.exec(position.trim());
  if (!match) return 'c/5';
  const [, letter, accidental, octave] = match;
  return `${letter.toLowerCase()}${accidental}/${octave}`;
}

/** Notehead enum → VexFlow key-string suffix (validNoteTypes in tables.js). */
export function noteheadSuffix(notehead: Notehead | undefined): string {
  switch (notehead) {
    case 'x':
      return '/x';
    case 'circle_x':
      return '/cx';
    case 'diamond':
      return '/d';
    case 'triangle':
      return '/tu';
    case 'normal':
    default:
      return '';
  }
}

/** Contract `type` → VexFlow duration code. */
export function durationCode(type: NotationType): string {
  switch (type) {
    case 'whole':
      return 'w';
    case 'half':
      return 'h';
    case 'quarter':
      return 'q';
    case 'eighth':
      return '8';
    case '16th':
      return '16';
    case '32nd':
      return '32';
    default:
      return 'q';
  }
}

/* ------------------------------------------------------------------ *
 * Confidence presentation (contract §4.4):
 *   >= 0.85          normal
 *   0.60 – 0.85      subtle marker
 *   < 0.60           prominent marker
 * Confidence is an aid, never proof.
 * ------------------------------------------------------------------ */

export type ConfidenceLevel = 'normal' | 'subtle' | 'prominent';

export function confidenceLevel(confidence: number): ConfidenceLevel {
  if (confidence >= 0.85) return 'normal';
  if (confidence >= 0.6) return 'subtle';
  return 'prominent';
}

export const CONFIDENCE_COPY =
  'Confidence is an aid, not proof. Every AI judgement here can be wrong — flagged items need your ears.';

/* ------------------------------------------------------------------ *
 * Staff-position ↔ vertical placement (treble positions, percussion clef)
 * ------------------------------------------------------------------ */

/** Half-space index, 0 = bottom line of the staff (E4). */
const LINE_TO_POSITION: Record<number, string> = {
  [-2]: 'C4',
  [-1]: 'D4',
  0: 'E4',
  1: 'F4',
  2: 'G4',
  3: 'A4',
  4: 'B4',
  5: 'C5',
  6: 'D5',
  7: 'E5',
  8: 'F5',
  9: 'G5',
  10: 'A5',
};

export const STAFF_POSITIONS: string[] = [
  'C4',
  'D4',
  'E4',
  'F4',
  'G4',
  'A4',
  'B4',
  'C5',
  'D5',
  'E5',
  'F5',
  'G5',
  'A5',
];

/**
 * Translate a click position into the legend's staff-position vocabulary.
 * This is a pure UI gesture mapping (click y → notation-profile position).
 */
export function staffPositionFromY(
  y: number,
  bottomLineY: number,
  spacingBetweenLines: number,
): string | null {
  const half = spacingBetweenLines / 2;
  const index = Math.round((bottomLineY - y) / half);
  return LINE_TO_POSITION[index] ?? null;
}

export function legendEntryForPosition(
  legend: LegendItem[],
  staffPosition: string,
): LegendItem | null {
  return legend.find((entry) => entry.staff_position === staffPosition) ?? null;
}

/* ------------------------------------------------------------------ *
 * Quantise-grid helpers (used only to build user controls)
 * ------------------------------------------------------------------ */

export function gridStepQuarters(quantiseGrid: string): number {
  switch (quantiseGrid) {
    case '1/8':
      return 0.5;
    case '1/16':
      return 0.25;
    case '1/32':
      return 0.125;
    case '1/4':
      return 1;
    default:
      return 0.25;
  }
}

export interface GridSlot {
  /** quarter-note units from the start of the measure */
  position: number;
  label: string;
}

/** Cells of the rhythmic-position picker for one measure. */
export function gridSlots(
  quantiseGrid: string,
  measureLengthQuarters: number,
  beatLengthQuarters: number,
): GridSlot[] {
  const step = gridStepQuarters(quantiseGrid);
  const count = Math.max(1, Math.round(measureLengthQuarters / step));
  const beatLength = beatLengthQuarters > 0 ? beatLengthQuarters : 1;
  const slots: GridSlot[] = [];
  for (let i = 0; i < count; i += 1) {
    const position = Number((i * step).toFixed(4));
    const beatNumber = Math.floor(position / beatLength) + 1;
    const withinBeat = position - (beatNumber - 1) * beatLength;
    const letters = ['', 'e', '&', 'a'];
    const letterIndex = Math.round(withinBeat / step);
    const letter = letterIndex > 0 ? (letters[letterIndex] ?? `+${letterIndex}`) : '';
    slots.push({ position, label: `${beatNumber}${letter}` });
  }
  return slots;
}

/**
 * Timestamp for a brand-new user hit.
 *
 * The contract's POST /events body requires `timestamp_seconds` and offers no
 * estimation endpoint, so the click's grid slot is translated into seconds
 * between two backend-provided anchors (the measure boundaries). The last
 * measure falls back to the backend tempo. No musical position is invented:
 * the backend re-aligns and re-quantises the event on its next read.
 */
export function timestampForSlot(input: {
  measureStartSeconds: number;
  nextMeasureStartSeconds: number | null;
  notationPosition: number;
  measureLengthQuarters: number;
  tempoBpm: number;
}): number {
  const {
    measureStartSeconds,
    nextMeasureStartSeconds,
    notationPosition,
    measureLengthQuarters,
    tempoBpm,
  } = input;
  const fraction =
    measureLengthQuarters > 0 ? notationPosition / measureLengthQuarters : 0;
  if (nextMeasureStartSeconds !== null && nextMeasureStartSeconds > measureStartSeconds) {
    return measureStartSeconds + fraction * (nextMeasureStartSeconds - measureStartSeconds);
  }
  const secondsPerQuarter = tempoBpm > 0 ? 60 / tempoBpm : 0.5;
  return measureStartSeconds + notationPosition * secondsPerQuarter;
}

export function instrumentLabel(instrument: Instrument): string {
  return instrument
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
