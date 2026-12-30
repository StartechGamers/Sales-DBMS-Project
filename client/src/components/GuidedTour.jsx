import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, Maximize2, Minimize2, X } from 'lucide-react';
import { TOUR_STEPS } from '../utils/format.js';

export function GuidedTour({ open, onClose, onNavigateTab }) {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState(null);
  const cardRef = useRef(null);

  const step = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];

  useEffect(() => {
    if (open) setStepIdx(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    onNavigateTab(step.tab);
  }, [open, step.tab, onNavigateTab]);

  useLayoutEffect(() => {
    if (!open) return;

    const measure = () => {
      if (!step.target) {
        setRect(null);
        return;
      }
      const el = document.querySelector(`[data-tour="${step.target}"]`);
      if (!el) {
        setRect(null);
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const top = Math.max(8, r.top - 6);
      const left = Math.max(8, r.left - 6);
      const width = Math.min(r.width + 12, vw - left - 8);
      const height = Math.min(r.height + 12, vh - top - 8);
      setRect({ top, left, width, height });
    };

    const timer = setTimeout(measure, 120);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, stepIdx, step.target]);

  useEffect(() => {
    if (!open) return;
    cardRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        if (stepIdx < TOUR_STEPS.length - 1) setStepIdx((i) => i + 1);
        else onClose();
      } else if (e.key === 'ArrowLeft' && stepIdx > 0) {
        setStepIdx((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stepIdx, onClose]);

  if (!open) return null;

  let cardStyle = null;
  if (rect) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(400, vw - 32);
    const cardH = 235;
    const spaceBelow = vh - (rect.top + rect.height);
    const spaceRight = vw - (rect.left + rect.width);
    const spaceAbove = rect.top;

    if (spaceBelow >= cardH + 20) {
      cardStyle = {
        top: `${rect.top + rect.height + 14}px`,
        left: `${Math.min(Math.max(16, rect.left), vw - cardW - 16)}px`
      };
    } else if (spaceRight >= cardW + 24) {
      cardStyle = {
        top: `${Math.min(Math.max(16, rect.top), vh - cardH - 16)}px`,
        left: `${rect.left + rect.width + 16}px`
      };
    } else if (spaceAbove >= cardH + 20) {
      cardStyle = {
        top: `${Math.max(16, rect.top - cardH - 14)}px`,
        left: `${Math.min(Math.max(16, rect.left), vw - cardW - 16)}px`
      };
    } else {
      cardStyle = {
        bottom: '20px',
        right: '20px'
      };
    }
  }

  const isZoomedOut = !rect;

  return (
    <div className="tour-layer" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect ? (
        <div
          className="tour-spotlight"
          style={{
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`
          }}
        />
      ) : (
        <div className="tour-backdrop-full" />
      )}

      <div
        ref={cardRef}
        tabIndex={-1}
        className={`tour-card ${isZoomedOut ? 'tour-card-centered' : ''}`}
        style={isZoomedOut ? undefined : cardStyle}
      >
        <div className="tour-card-head">
          <span className="tour-mode-pill">
            {isZoomedOut ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            {step.mode} · {stepIdx + 1}/{TOUR_STEPS.length}
          </span>
          <button type="button" className="btn btn-icon" aria-label="Close guide" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <h2 id="tour-title" className="tour-title">{step.title}</h2>
        <p className="tour-body">{step.body}</p>
        <div className="tour-tip">
          <Compass size={14} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{step.tip}</span>
        </div>

        <div className="tour-footer">
          <div className="tour-dots" aria-label={`Step ${stepIdx + 1} of ${TOUR_STEPS.length}`}>
            {TOUR_STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={`tour-dot ${i === stepIdx ? 'active' : ''}`}
                aria-label={`Go to step ${i + 1}: ${s.title}`}
                onClick={() => setStepIdx(i)}
              />
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {stepIdx > 0 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setStepIdx((i) => i - 1)}>
                <ArrowLeft size={13} /> Back
              </button>
            )}
            {stepIdx < TOUR_STEPS.length - 1 ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setStepIdx((i) => i + 1)}>
                Next <ArrowRight size={13} className="m-arrow" />
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
                Done
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
