import React from 'react';
import { STATUS_LABELS } from '../utils/format.js';

export function StatusBadge({ status }) {
  const key = status || 'not_booked';
  return (
    <span className={`status-badge status-${key}`}>
      {STATUS_LABELS[key] || key}
    </span>
  );
}
