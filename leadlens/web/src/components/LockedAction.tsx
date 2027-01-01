import { useState } from "react";
import { Icon, type IconName } from "./Icon";
import { Sheet } from "./Sheet";

interface LockedActionProps {
  /** As on the button that a paid plan has here. */
  label: string;
  /** The lead's name, for screen readers. */
  title: string;
  className: string;
  /** In place of the label where there is little room, with a small lock on it. */
  icon?: IconName;
}

/** In place of an action that the plan does not include. Says what it would do, and how to get it. */
export function LockedAction({ label, title, className, icon }: LockedActionProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`${className} ${icon ? "" : "text-muted"}`}
        aria-haspopup="dialog"
        aria-label={`${label} ${title}, needs a paid plan`}
        title={`${label}: needs a paid plan`}
        onClick={() => setOpen(true)}
      >
        {icon ? (
          <span className="relative">
            <Icon name={icon} className="size-4.5 opacity-60" strokeWidth={2} />
            <span className="absolute -right-1.5 -bottom-1.5 flex size-3.5 items-center justify-center rounded-full bg-panel">
              <Icon name="lock" className="size-2.5" strokeWidth={2.8} />
            </span>
          </span>
        ) : (
          <>
            <Icon name="lock" className="size-5 text-muted!" strokeWidth={2} />
            {label}
          </>
        )}
      </button>
      {open && (
        <Sheet
          title="Message leads with Pro"
          description="WhatsApp and email open with the contact and a first message filled in."
          onClose={() => setOpen(false)}
        >
          <ul className="space-y-2 text-[0.9375rem] text-body">
            {["No monthly limit on card scans", "AI card review, Hot, Warm and Cold ratings", "Cloud sync on all your devices"].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Icon name="check" className="mt-1 size-4 text-accent-text" strokeWidth={2.4} />
                {item}
              </li>
            ))}
          </ul>
          <p className="text-[0.875rem] text-muted">
            On Free you can still call, copy the details, save the contact and export everything as CSV.
          </p>
          <a href="#/plans" className="btn btn-primary w-full">
            View plans
          </a>
        </Sheet>
      )}
    </>
  );
}
