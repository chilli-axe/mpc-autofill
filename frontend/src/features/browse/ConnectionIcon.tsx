export function ConnectionIcon({ connected }: { connected: boolean }) {
  const gap = connected ? 1.4 : 5;
  return (
    <svg
      aria-hidden="true"
      width="1.25em"
      height="1.25em"
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <g transform="translate(12 12) rotate(45)">
        <path d="M0 -15v8 M0 15v-8" />
        {!connected && <path d="M-2.6 -5v5 M2.6 -5v5" />}
        {[0, 180].map((angle) => (
          <g key={angle} transform={`rotate(${angle}) translate(0 ${gap})`}>
            <path d="M-6.5 0h13" />
            <path d="M-5.5 0v2a5.5 5.5 0 0 0 11 0v-2Z" stroke="none" />
          </g>
        ))}
      </g>
    </svg>
  );
}
