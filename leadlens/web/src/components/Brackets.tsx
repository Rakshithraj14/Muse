const CORNERS = [
  "top-0 left-0 border-t-3 border-l-3 rounded-tl-xl",
  "top-0 right-0 border-t-3 border-r-3 rounded-tr-xl",
  "bottom-0 left-0 border-b-3 border-l-3 rounded-bl-xl",
  "right-0 bottom-0 border-r-3 border-b-3 rounded-br-xl",
];

/** Cyan viewfinder corners. Fills the nearest positioned parent. */
export function Brackets({ className = "inset-0" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute ${className}`}>
      {CORNERS.map((corner) => (
        <span key={corner} className={`absolute size-7 border-cyan ${corner}`} />
      ))}
    </div>
  );
}
