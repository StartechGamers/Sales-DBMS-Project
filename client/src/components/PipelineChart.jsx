import React, { useState } from 'react';

const SEGMENTS = [
  { key: 'booked', label: 'Booked', color: 'var(--positive)' },
  { key: 'open_inquiries', label: 'Open inquiries', color: 'var(--chart-1)' },
  { key: 'follow_ups', label: 'Follow-ups', color: 'var(--chart-3)' },
  { key: 'lost', label: 'Lost', color: 'var(--chart-lost)' }
];

export function PipelineChart({ kpis, onSelectSegment }) {
  const [hovered, setHovered] = useState(null);

  if (!kpis) return null;

  const totalRaw = SEGMENTS.reduce((sum, seg) => sum + (kpis[seg.key] || 0), 0);
  const total = Math.max(totalRaw, 1);
  const bookedRate = totalRaw > 0 ? Math.round(((kpis.booked || 0) / total) * 100) : 0;

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;

  const arcs = SEGMENTS.map((seg) => {
    const value = kpis[seg.key] || 0;
    const fraction = value / total;
    const length = fraction * circumference;
    const dashOffset = -offsetAcc;
    offsetAcc += length;
    const pct = totalRaw > 0 ? Math.round(fraction * 100) : 0;
    return { ...seg, value, pct, length, dashOffset };
  });

  const activeSeg = hovered ? arcs.find((a) => a.key === hovered) : null;

  return (
    <div className="chart-wrap">
      <div className="donut-box">
        <svg viewBox="0 0 164 164" className="donut-svg" role="img" aria-label="Pipeline status distribution">
          <circle
            cx="82"
            cy="82"
            r={radius}
            fill="none"
            stroke="var(--rule)"
            strokeWidth="10"
          />
          {arcs.map((arc) => (
            arc.value > 0 && (
              <circle
                key={arc.key}
                cx="82"
                cy="82"
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={hovered === arc.key ? 13 : 10}
                strokeDasharray={`${arc.length} ${circumference}`}
                strokeDashoffset={arc.dashOffset}
                strokeLinecap="butt"
                transform="rotate(-90 82 82)"
                className="donut-arc"
                onMouseEnter={() => setHovered(arc.key)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSelectSegment(arc.key)}
              />
            )
          ))}
        </svg>
        <div className="donut-center">
          <span className="donut-num">{activeSeg ? activeSeg.value.toLocaleString() : `${bookedRate}%`}</span>
          <span className="donut-cap">{activeSeg ? activeSeg.label : 'Booked rate'}</span>
        </div>
      </div>

      <div className="legend-table">
        <div className="legend-header">
          <span>Status</span>
          <span style={{ textAlign: 'right' }}>Count</span>
          <span style={{ textAlign: 'right' }}>Share</span>
        </div>
        {arcs.map((arc) => (
          <button
            key={arc.key}
            type="button"
            className={`legend-row ${hovered === arc.key ? 'active' : ''}`}
            onMouseEnter={() => setHovered(arc.key)}
            onMouseLeave={() => setHovered(null)}
            onClick={() => onSelectSegment(arc.key)}
          >
            <span className="legend-name-cell">
              <span className="legend-dot" style={{ background: arc.color }} aria-hidden="true" />
              <span>{arc.label}</span>
            </span>
            <span className="legend-val">{arc.value.toLocaleString()}</span>
            <span className="legend-pct">{arc.pct}%</span>
          </button>
        ))}
      </div>
    </div>
  );
}
