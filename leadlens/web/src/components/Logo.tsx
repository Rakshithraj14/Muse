/** The same glyph as public/icon.svg, followed by the wordmark. */
export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <svg
        aria-hidden="true"
        viewBox="0 0 32 32"
        className="size-8 shrink-0 drop-shadow-[0_2px_6px_rgb(11_22_38/0.18)]"
        fill="none"
      >
        <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="#0c1424" stroke="#243552" />
        <g strokeWidth="1.8" strokeLinecap="round" transform="translate(5.2 5.2) scale(0.9)">
          <circle cx="12" cy="12" r="10" stroke="#229cff" />
          <path
            stroke="#35d0e0"
            d="M14.31 8l5.74 9.94M9.69 8h11.48M7.38 12l5.74-9.94M9.69 16 3.95 6.06M14.31 16H2.83M16.62 12l-5.74 9.94"
          />
        </g>
      </svg>
      <span className="text-[1.0625rem] font-black tracking-tight text-text italic sm:text-xl">
        Lead<span className="text-accent-text">Lens</span>
      </span>
    </span>
  );
}
