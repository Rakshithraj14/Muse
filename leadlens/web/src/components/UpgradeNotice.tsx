import type { ReactNode } from "react";

interface UpgradeNoticeProps {
  children: ReactNode;
  /** Read out at once, for an answer to something the user has just done. */
  isAlert?: boolean;
}

/** What the plan does not include, with the way to change that. */
export function UpgradeNotice({ children, isAlert = false }: UpgradeNoticeProps) {
  return (
    <div
      role={isAlert ? "alert" : undefined}
      className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-warning/40 bg-warning/8 px-4 py-3"
    >
      <p className="min-w-0 flex-1 basis-48 text-[0.875rem] font-semibold text-text">{children}</p>
      <a href="#/plans" className="btn min-h-11 px-4 text-sm">
        View plans
      </a>
    </div>
  );
}
