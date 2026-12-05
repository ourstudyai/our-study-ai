'use client';

// One back button for the whole app: a real arrow, large tap area.
// Icon only by default; pass a label (e.g. "Back", "Dashboard") for a pill.
export default function BackButton({ onClick, label, size = 40 }: { onClick: () => void; label?: string; size?: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ? undefined : 'Go back'}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', flexShrink: 0,
        height: size + 'px', minWidth: size + 'px', padding: label ? '0 16px 0 12px' : 0,
        borderRadius: '99px', border: '1px solid var(--border-strong)',
        background: 'var(--gold-dim)', color: 'var(--gold)',
        fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 12H5" />
        <path d="M11 6l-6 6 6 6" />
      </svg>
      {label && <span>{label}</span>}
    </button>
  );
}
