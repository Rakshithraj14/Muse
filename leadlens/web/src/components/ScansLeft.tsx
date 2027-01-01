import { usePlan } from "../plan";
import { Icon } from "./Icon";

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });
const shortDayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** How many photos can be read in the current monthly cycle. Nothing to show without a limit. */
export function ScansLeftChip() {
  const { used, limit, resetsAt } = usePlan().scans;
  if (limit === null || used >= limit) return null;
  const left = limit - used;
  const resetDate = new Date(resetsAt);
  return (
    <a
      href="#/plans"
      className={`chip min-h-8 shrink-0 ${left <= 3 ? "border-warning/45 bg-warning/12 text-warning" : "border-hairline text-muted"}`}
      title={`${left} of ${limit} free card scans left · resets ${dayFormat.format(resetDate)}`}
    >
      <Icon name="aperture" className="size-3.5" strokeWidth={2.2} />
      <span>{left} of {limit} scans left</span>
      <span className="opacity-75">· Resets {shortDayFormat.format(resetDate)}</span>
    </a>
  );
}

/** Once every free scan of the cycle is used. */
export function NoScansNotice() {
  const { used, limit, resetsAt } = usePlan().scans;
  if (limit === null || used < limit) return null;
  return (
    <section aria-labelledby="no-scans" className="panel fade space-y-3.5 border-warning/40 bg-warning/8">
      <div className="space-y-1">
        <h2 id="no-scans" className="text-[1.125rem]">
          Your {limit} free card scans are used
        </h2>
        <p className="text-[0.9375rem] text-body">
          You get {limit} more on {dayFormat.format(new Date(resetsAt))}. QR codes, pasted text and typing a lead in still work.
        </p>
      </div>
      <a href="#/plans" className="btn btn-primary max-sm:w-full">
        Scan without a limit
      </a>
    </section>
  );
}
