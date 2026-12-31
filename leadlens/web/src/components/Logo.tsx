/** The same glyph as public/icon.svg, followed by the wordmark. */
export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <svg
        aria-hidden="true"
        viewBox="0 0 32 32"
        className="size-8.5 shrink-0 drop-shadow-[0_2px_8px_rgb(0_0_0/0.22)]"
        fill="none"
      >
        <rect width="32" height="32" rx="10" fill="#c8f135" />
        <g
          stroke="#0b0d06"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          transform="translate(5.8 5.8) scale(0.85)"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M14.31 8l5.74 9.94M9.69 8h11.48M7.38 12l5.74-9.94M9.69 16 3.95 6.06M14.31 16H2.83M16.62 12l-5.74 9.94" />
        </g>
      </svg>
      <span className="font-heading text-[1.125rem] font-extrabold tracking-[-0.025em] text-text sm:text-[1.25rem]">
        Lead<span className="text-accent-text">Lens</span>
      </span>
    </span>
  );
}
