'use client';

// Quiet link to the Somascan Fathers Digital Library (an external site). Opens in a new tab.
export default function ExternalLibraryButton() {
  return (
    <a
      href="https://library.somascanfathersnigeria.com"
      target="_blank"
      rel="noopener noreferrer"
      title="Opens the Somascan Fathers Digital Library in a new tab"
      aria-label="External source: Somascan Fathers Digital Library (opens in a new tab)"
      style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', textDecoration: 'none', borderBottom: '1px solid var(--border)', paddingBottom: '1px' }}
    >
      Somascan Library ↗
    </a>
  );
}
