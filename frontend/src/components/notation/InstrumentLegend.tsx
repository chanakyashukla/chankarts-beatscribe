/**
 * Instrument legend — every score MUST carry one (derived from legend[]).
 * Each entry renders its actual notehead shape + staff position with the
 * same VexFlow renderer used for the score.
 */

import { useEffect, useRef } from 'react';
import { Formatter, Renderer, Stave, StaveNote, Stem, Voice } from 'vexflow';

import type { LegendItem } from '../../types/contract';
import { noteheadSuffix, staffPositionToKey } from './notationMapping';

function LegendGlyph({ item }: { item: LegendItem }) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = '';

    const width = 58;
    const height = 54;
    try {
      const renderer = new Renderer(host, Renderer.Backends.SVG);
      renderer.resize(width, height);
      const ctx = renderer.getContext();

      const stave = new Stave(4, 18, 42);
      stave.setContext(ctx);
      stave.draw();

      const note = new StaveNote({
        keys: [staffPositionToKey(item.staff_position) + noteheadSuffix(item.notehead)],
        duration: 'q',
        clef: 'percussion',
        stemDirection: item.stem === 'down' ? Stem.DOWN : Stem.UP,
      });
      const voice = new Voice({ numBeats: 4, beatValue: 4 }).setMode(Voice.Mode.SOFT);
      voice.addTickables([note]);
      new Formatter().joinVoices([voice]).format([voice], 28, { stave, context: ctx });
      voice.draw(ctx, stave);
    } catch {
      /* legend glyph is illustrative only */
    }
  }, [item]);

  return (
    <div
      className="legend-glyph"
      ref={hostRef}
      aria-hidden="true"
      data-notehead={item.notehead}
    />
  );
}

export function InstrumentLegend({
  legend,
  title = 'Instrument legend',
}: {
  legend: LegendItem[];
  title?: string;
}) {
  return (
    <div>
      <div className="panel-title" style={{ color: 'var(--paper-muted)' }}>
        {title}
      </div>
      <div className="legend-grid">
        {legend.map((item) => (
          <div className="legend-item" key={`${item.instrument}-${item.staff_position}-${item.notehead}`}>
            <LegendGlyph item={item} />
            <div>
              <span className="legend-label">{item.label}</span>
              <span className="legend-pos">
                {item.staff_position} · {item.notehead} head · stem {item.stem}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
