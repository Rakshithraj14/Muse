const CORNERS = [
  "top-0 left-0 border-t-[2.5px] border-l-[2.5px] rounded-tl-xl",
  "top-0 right-0 border-t-[2.5px] border-r-[2.5px] rounded-tr-xl",
  "bottom-0 left-0 border-b-[2.5px] border-l-[2.5px] rounded-bl-xl",
  "right-0 bottom-0 border-r-[2.5px] border-b-[2.5px] rounded-br-xl",
];

/** Cyan viewfinder corners. Fills the nearest positioned parent. */
export function Brackets({ className = "inset-0" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute ${className}`}>
      {CORNERS.map((corner) => (
        <span
          key={corner}
          className={`absolute size-6 border-cyan drop-shadow-[0_0_8px_rgb(53_208_224/0.45)] sm:size-7 ${corner}`}
        />
      ))}
    </div>
  );
}
