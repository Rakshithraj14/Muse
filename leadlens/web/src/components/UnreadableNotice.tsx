import { useState } from "react";
import { downloadUnreadable, eventStore, leadStore, useUnreadable } from "../leads";
import { Icon } from "./Icon";

/** Says when saved leads or events could not be read, so they never seem to just be gone. */
export function UnreadableNotice() {
  return (
    <>
      <Notice store={leadStore} what="leads" />
      <Notice store={eventStore} what="events" />
    </>
  );
}

function Notice({ store, what }: { store: typeof leadStore | typeof eventStore; what: string }) {
  const data = useUnreadable(store);
  const [confirming, setConfirming] = useState(false);
  if (data === null) return null;
  return (
    <section
      role="alert"
      className="mx-auto mb-5 max-w-[44rem] space-y-3.5 rounded-[22px] border border-warning/40 bg-warning/8 p-4"
    >
      <div className="flex items-start gap-3">
        <Icon name="alertCircle" className="mt-0.5 size-5 text-warning" strokeWidth={2} />
        <div>
          <p className="font-heading text-[1.0625rem] font-extrabold text-text">
            Some saved {what} could not be read
          </p>
          <p className="mt-0.5 text-[0.875rem] text-body">
            The stored data is damaged. It was set aside, not deleted. Download it before you
            discard it, as parts may still be recoverable.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => downloadUnreadable(data)}>
          <Icon name="download" className="size-4" strokeWidth={2.2} />
          Download it
        </button>
        {confirming ? (
          <>
            <button
              type="button"
              className="btn btn-danger-solid min-h-11 px-4 text-sm"
              onClick={() => {
                setConfirming(false);
                store.discardUnreadable();
              }}
            >
              Discard for good
            </button>
            <button type="button" className="btn btn-quiet text-sm" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-quiet text-sm" onClick={() => setConfirming(true)}>
            Discard
          </button>
        )}
      </div>
    </section>
  );
}
