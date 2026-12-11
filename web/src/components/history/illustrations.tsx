/** Empty History: an open notebook with a few faint lines on the left page and a 7 × 3 grid of open cells on the right, one done cell glowing. */
export function NotebookIllustration() {
  const cells = Array.from({ length: 21 }, (_, i) => ({
    x: 61 + (i % 7) * 6.2,
    y: 34 + Math.floor(i / 7) * 8,
    i,
  }));
  return (
    <svg
      viewBox="0 0 112 96"
      aria-hidden="true"
      focusable="false"
      data-calm-hide
      className="h-[96px] w-[112px]"
    >
      <path
        d="M8 22 Q32 14 56 22 L56 82 Q32 74 8 82 Z"
        className="fill-[color-mix(in_oklch,var(--muted-foreground)_18%,transparent)]"
      />
      <path
        d="M104 22 Q80 14 56 22 L56 82 Q80 74 104 82 Z"
        className="fill-[color-mix(in_oklch,var(--muted-foreground)_18%,transparent)]"
      />
      <path d="M56 22 L56 82" className="stroke-muted-foreground" strokeWidth="1.5" />
      <path
        d="M18 36 Q30 33 46 36 M18 46 Q30 43 46 46 M18 56 Q28 53.5 38 56"
        className="fill-none stroke-muted-foreground"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.35"
      />
      {cells.map(({ x, y, i }) =>
        i === 10 ? (
          <g key={i}>
            <g className="ember-coal">
              <circle cx={x + 2.3} cy={y + 2.3} r="6.5" className="fill-done" opacity="0.28" />
            </g>
            <rect x={x} y={y} width="4.6" height="4.6" rx="1.2" className="fill-done" />
          </g>
        ) : (
          <rect
            key={i}
            x={x}
            y={y}
            width="4.6"
            height="4.6"
            rx="1.2"
            className="fill-none stroke-muted-foreground"
            strokeWidth="0.8"
            opacity="0.5"
          />
        ),
      )}
    </svg>
  );
}

/** The quiet desktop placeholder beside the calendar: a small calendar page, notebook-sized, with one week and one soft done day. */
export function CalendarIllustration() {
  return (
    <svg
      viewBox="0 0 112 96"
      aria-hidden="true"
      focusable="false"
      data-calm-hide
      className="h-[96px] w-[112px]"
    >
      <rect
        x="14"
        y="14"
        width="84"
        height="68"
        rx="9"
        className="fill-[color-mix(in_oklch,var(--muted-foreground)_18%,transparent)]"
      />
      <path
        d="M14 34V23a9 9 0 0 1 9-9h66a9 9 0 0 1 9 9v11Z"
        className="fill-[color-mix(in_oklch,var(--muted-foreground)_30%,transparent)]"
      />
      <path
        d="M35 8V20M77 8V20"
        className="stroke-muted-foreground"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {Array.from({ length: 7 }, (_, i) => (
        <rect
          key={i}
          x={21 + i * 10.5}
          y="44"
          width="6"
          height="2"
          rx="1"
          className="fill-muted-foreground"
          opacity="0.35"
        />
      ))}
      {Array.from({ length: 7 }, (_, i) =>
        i === 2 ? (
          <rect
            key={i}
            x={20 + i * 10.5}
            y="52"
            width="8"
            height="8"
            rx="2"
            className="fill-done"
            opacity="0.85"
          />
        ) : (
          <rect
            key={i}
            x={20 + i * 10.5}
            y="52"
            width="8"
            height="8"
            rx="2"
            className="fill-none stroke-muted-foreground"
            strokeWidth="1"
            opacity="0.5"
          />
        ),
      )}
    </svg>
  );
}
