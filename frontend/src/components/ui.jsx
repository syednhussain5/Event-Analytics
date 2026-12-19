// Small shared UI pieces.
export const STATUS_LABEL = { healthy: 'Healthy', needs_attention: 'Needs attention', at_risk: 'At risk' };
export const BOTTLENECK_LABEL = { reach: 'Few people are seeing it', conversion: 'Visitors are not registering', momentum: 'Registrations are slowing' };

export function Score({ value, status, size = 'md' }) {
  return (
    <span className={`score ${status} ${size}`} title={`Health score ${value}/100`}>
      {value}
    </span>
  );
}

export function StatusTag({ status }) {
  return <span className={`tag ${status}`}>{STATUS_LABEL[status] || status}</span>;
}

export function Bar({ value, max, status }) {
  const pct = Math.min(100, Math.round((value / Math.max(max, 1)) * 100));
  return (
    <span className="bar" aria-label={`${value} of ${max}`}>
      <span className={`bar-fill ${status || ''}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

export function Modal({ title, onClose, children }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Loading({ label = 'Loading' }) {
  return <div className="loading">{label}…</div>;
}

export function ErrorNote({ error }) {
  return error ? <div className="error-note">{error}</div> : null;
}
