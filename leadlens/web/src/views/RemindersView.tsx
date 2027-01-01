import type { Lead, PushStatus, Reminder } from "@leadlens/shared";
import { reminderTimeSchema } from "@leadlens/shared/schemas";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Icon } from "../components/Icon";
import { PillSelect } from "../components/PillSelect";
import { SectionTabs } from "../components/SectionTabs";
import {
  isPushSupported,
  loadLocalPushMeta,
  notificationPermission,
  subscribeToPush,
  unsubscribeFromPush,
  type LocalPushMeta,
} from "../core/push";
import {
  addDays,
  buildReminderLists,
  formatDueLabel,
  isValidDateString,
  todayDay,
  type ReminderListItem,
} from "../core/reminders";
import { leadStore, titleOf, useLeads } from "../leads";
import { reminderStore, useReminders } from "../reminders";
import { useRoute } from "../route";
import { browserStorage } from "../storage";
import { sync, useSyncStatus } from "../sync";

type ViewFilter = "open" | "overdue" | "upcoming" | "completed";

const completedFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

interface UndoState {
  label: string;
  undo: () => void;
}

export function RemindersView() {
  const leads = useLeads();
  const reminders = useReminders();
  const { options } = useRoute();
  const preselectLeadId = options.get("lead");

  const today = todayDay();
  const lists = useMemo(() => buildReminderLists(reminders, leads, today), [reminders, leads, today]);

  const [filter, setFilter] = useState<ViewFilter>("open");
  const [dialog, setDialog] = useState<
    { mode: "new"; leadId: string | null } | { mode: "edit"; reminder: Reminder } | null
  >(null);
  const [error, setError] = useState("");
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [confirmClearCompleted, setConfirmClearCompleted] = useState(false);

  // If navigated from a lead card (`#/reminders?lead=...`), open the new-reminder dialog pre-linked.
  const openedForParam = useRef<string | null>(null);
  useEffect(() => {
    if (!preselectLeadId || openedForParam.current === preselectLeadId) return;
    if (!leads.some((lead) => lead.id === preselectLeadId)) return;
    openedForParam.current = preselectLeadId;
    setDialog({ mode: "new", leadId: preselectLeadId });
  }, [preselectLeadId, leads]);

  function completeItem(item: ReminderListItem) {
    try {
      setError("");
      if (item.kind === "reminder") {
        const id = item.reminder.id;
        reminderStore.complete(id);
        setUndoState({
          label: `Completed "${item.reminder.title}"`,
          undo: () => reminderStore.reopen(id),
        });
      } else {
        const leadId = item.lead.id;
        const previousDate = item.dueDate;
        const name = titleOf(item.lead);
        const historyEntry = reminderStore.recordCompleted({
          leadId,
          title: `Followed up with ${name}`,
          note: item.lead.company ? `Lead at ${item.lead.company}` : "",
          dueDate: previousDate,
          dueTime: null,
        });
        leadStore.update(leadId, { followUpDate: null });
        setUndoState({
          label: `Followed up with ${name}`,
          undo: () => {
            leadStore.update(leadId, { followUpDate: previousDate });
            reminderStore.remove(historyEntry.id);
          },
        });
      }
    } catch {
      setError("Could not update reminder. Browser storage may be full or blocked.");
    }
  }

  function snoozeItem(item: ReminderListItem) {
    try {
      setError("");
      if (item.kind === "reminder") {
        reminderStore.snooze(item.reminder.id, 1);
      } else {
        const base = item.dueDate < today ? today : item.dueDate;
        leadStore.update(item.lead.id, { followUpDate: addDays(base, 1) });
      }
    } catch {
      setError("Could not snooze item. Browser storage may be full or blocked.");
    }
  }

  function removeReminder(id: string) {
    try {
      setError("");
      reminderStore.remove(id);
    } catch {
      setError("Could not delete reminder. Browser storage may be full or blocked.");
    }
  }

  function reopenReminder(id: string) {
    try {
      setError("");
      reminderStore.reopen(id);
    } catch {
      setError("Could not reopen reminder. Browser storage may be full or blocked.");
    }
  }

  function clearHistory() {
    try {
      setError("");
      reminderStore.clearCompleted();
      setConfirmClearCompleted(false);
    } catch {
      setError("Could not clear completed history. Browser storage may be full or blocked.");
    }
  }

  const upcomingCombined = useMemo(
    () => [...lists.today, ...lists.upcoming],
    [lists.today, lists.upcoming],
  );

  const filterTabs: ReadonlyArray<{ id: ViewFilter; label: string; count: number }> = [
    { id: "open", label: "All open", count: lists.counts.openTotal },
    { id: "overdue", label: "Overdue", count: lists.counts.overdue },
    { id: "upcoming", label: "Upcoming", count: lists.counts.today + lists.counts.upcoming },
    { id: "completed", label: "Completed", count: lists.counts.completed },
  ];

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <SectionTabs current="Reminders" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[0.875rem] font-medium text-muted">
            Follow-up dates from leads and custom reminders in one place.
          </p>
          <button
            type="button"
            className="btn btn-primary min-h-11 px-4 text-sm sm:shrink-0"
            onClick={() => setDialog({ mode: "new", leadId: null })}
          >
            <Icon name="plus" className="size-4.5" strokeWidth={2.4} />
            New reminder
          </button>
        </div>
      </div>

      {/* Summary numerals */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => setFilter("overdue")}
          className="stat-hero flex cursor-pointer flex-col justify-between p-4 text-left transition-transform duration-150 active:scale-[0.98] sm:p-5"
        >
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[0.6875rem] font-bold tracking-[0.04em] text-[#dfe4d5] uppercase">
            <span
              aria-hidden="true"
              className={`size-1.5 rounded-full ${lists.counts.overdue > 0 ? "bg-danger" : "bg-lime-frame"}`}
            />
            Overdue
          </span>
          <p
            className={`numeral mt-3 text-[2.5rem] sm:text-[3.25rem] ${
              lists.counts.overdue > 0 ? "text-[#f87171]" : "text-lime-frame"
            }`}
          >
            {lists.counts.overdue}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilter("upcoming")}
          className="panel flex cursor-pointer flex-col justify-between p-4 text-left transition-transform duration-150 active:scale-[0.98] sm:p-5"
        >
          <p className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Today</p>
          <p
            className={`numeral mt-3 text-[2.375rem] sm:text-[3rem] ${
              lists.counts.today > 0 ? "text-accent-text" : "text-text"
            }`}
          >
            {lists.counts.today}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilter("upcoming")}
          className="panel flex cursor-pointer flex-col justify-between p-4 text-left transition-transform duration-150 active:scale-[0.98] sm:p-5"
        >
          <p className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Upcoming</p>
          <p className="numeral mt-3 text-[2.375rem] text-text sm:text-[3rem]">
            {lists.counts.upcoming}
          </p>
        </button>
      </div>

      {/* Filter pills */}
      <div
        role="group"
        aria-label="Filter reminders"
        className="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0"
      >
        {filterTabs.map(({ id, label, count }) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
            className="group inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-hairline bg-panel px-3 text-[0.8125rem] font-semibold text-muted transition-[background-color,border-color,color,transform] duration-150 hover:border-border hover:text-text active:scale-[0.97] aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:font-extrabold aria-pressed:text-on-accent sm:min-h-11 sm:gap-2 sm:px-4 sm:text-[0.875rem]"
          >
            <span>{label}</span>
            <span className="rounded-full bg-pill px-2 py-0.5 text-[0.75rem] leading-none font-bold text-text tabular-nums group-aria-pressed:bg-chip-count-active group-aria-pressed:text-on-accent">
              {count}
            </span>
          </button>
        ))}
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[18px] border border-danger/35 bg-danger/10 px-4 py-3 text-sm font-semibold text-danger"
        >
          <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      {undoState && (
        <div
          role="status"
          className="fade flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-accent-text/30 bg-accent-soft px-4 py-3 text-sm font-semibold text-text"
        >
          <span className="flex items-center gap-2">
            <Icon name="checkCircle" className="size-4.5 text-accent-text" strokeWidth={2.2} />
            {undoState.label}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn min-h-9 px-3 text-xs"
              onClick={() => {
                try {
                  undoState.undo();
                } catch {
                  setError("Could not undo that change. Browser storage may be blocked.");
                }
                setUndoState(null);
              }}
            >
              <Icon name="rotateCcw" className="size-3.5" strokeWidth={2.2} />
              Undo
            </button>
            <button
              type="button"
              className="icon-btn size-9"
              aria-label="Dismiss"
              onClick={() => setUndoState(null)}
            >
              <Icon name="x" className="size-4" />
            </button>
          </div>
        </div>
      )}

      {filter === "open" && (
        <div className="space-y-6">
          {lists.counts.openTotal === 0 ? (
            <EmptyState
              title="All caught up"
              body="Add a custom reminder or set a follow-up date on any lead so nothing slips through."
              action={
                <button
                  type="button"
                  className="btn btn-primary min-h-12 px-6"
                  onClick={() => setDialog({ mode: "new", leadId: null })}
                >
                  <Icon name="plus" className="size-4.5" strokeWidth={2.4} />
                  Create your first reminder
                </button>
              }
            />
          ) : (
            <>
              {lists.overdue.length > 0 && (
                <ReminderSection
                  title="Overdue"
                  tone="danger"
                  items={lists.overdue}
                  today={today}
                  onComplete={completeItem}
                  onSnooze={snoozeItem}
                  onEdit={(reminder) => setDialog({ mode: "edit", reminder })}
                  onDelete={removeReminder}
                />
              )}
              {lists.today.length > 0 && (
                <ReminderSection
                  title="Due today"
                  tone="accent"
                  items={lists.today}
                  today={today}
                  onComplete={completeItem}
                  onSnooze={snoozeItem}
                  onEdit={(reminder) => setDialog({ mode: "edit", reminder })}
                  onDelete={removeReminder}
                />
              )}
              {lists.upcoming.length > 0 && (
                <ReminderSection
                  title="Upcoming"
                  tone="muted"
                  items={lists.upcoming}
                  today={today}
                  onComplete={completeItem}
                  onSnooze={snoozeItem}
                  onEdit={(reminder) => setDialog({ mode: "edit", reminder })}
                  onDelete={removeReminder}
                />
              )}
            </>
          )}
        </div>
      )}

      {filter === "overdue" && (
        lists.overdue.length === 0 ? (
          <EmptyState
            title="No overdue items"
            body="You are on top of every follow-up and reminder right now."
          />
        ) : (
          <ReminderSection
            title="Overdue"
            tone="danger"
            items={lists.overdue}
            today={today}
            onComplete={completeItem}
            onSnooze={snoozeItem}
            onEdit={(reminder) => setDialog({ mode: "edit", reminder })}
            onDelete={removeReminder}
          />
        )
      )}

      {filter === "upcoming" && (
        upcomingCombined.length === 0 ? (
          <EmptyState
            title="Nothing upcoming yet"
            body="Schedule a reminder or pick a follow-up date when editing a lead."
            action={
              <button
                type="button"
                className="btn btn-primary min-h-12 px-6"
                onClick={() => setDialog({ mode: "new", leadId: null })}
              >
                <Icon name="plus" className="size-4.5" strokeWidth={2.4} />
                New reminder
              </button>
            }
          />
        ) : (
          <div className="space-y-6">
            {lists.today.length > 0 && (
              <ReminderSection
                title="Due today"
                tone="accent"
                items={lists.today}
                today={today}
                onComplete={completeItem}
                onSnooze={snoozeItem}
                onEdit={(reminder) => setDialog({ mode: "edit", reminder })}
                onDelete={removeReminder}
              />
            )}
            {lists.upcoming.length > 0 && (
              <ReminderSection
                title="Later"
                tone="muted"
                items={lists.upcoming}
                today={today}
                onComplete={completeItem}
                onSnooze={snoozeItem}
                onEdit={(reminder) => setDialog({ mode: "edit", reminder })}
                onDelete={removeReminder}
              />
            )}
          </div>
        )
      )}

      {filter === "completed" && (
        lists.completed.length === 0 ? (
          <EmptyState
            title="No completed history yet"
            body="When you finish a reminder or lead follow-up, it shows up here."
          />
        ) : (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[1.125rem]">Completed history</h2>
              {confirmClearCompleted ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="btn min-h-10 px-3 text-xs"
                    onClick={() => setConfirmClearCompleted(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-solid min-h-10 px-3 text-xs"
                    onClick={clearHistory}
                  >
                    Clear all
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-quiet min-h-10 px-3 text-xs"
                  onClick={() => setConfirmClearCompleted(true)}
                >
                  Clear history
                </button>
              )}
            </div>

            <ul className="space-y-2.5">
              {lists.completed.map((item) => {
                const lead = item.leadId ? leads.find((l) => l.id === item.leadId) : undefined;
                return (
                  <li key={item.id} className="panel flex flex-wrap items-start justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="flex items-center gap-2 font-semibold text-muted line-through decoration-muted/60">
                        <Icon name="checkCircle" className="size-4 shrink-0 text-success" strokeWidth={2.2} />
                        <span className="wrap-anywhere">{item.title}</span>
                      </p>
                      {lead && (
                        <p className="text-[0.8125rem] font-medium text-muted">
                          Lead: {titleOf(lead)}
                        </p>
                      )}
                      {item.note && (
                        <p className="text-[0.8125rem] whitespace-pre-line text-muted">{item.note}</p>
                      )}
                      {item.completedAt && (
                        <p className="text-[0.75rem] font-semibold text-muted tabular-nums">
                          Done {completedFormat.format(new Date(item.completedAt))}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="btn min-h-10 px-3 text-xs"
                        onClick={() => reopenReminder(item.id)}
                      >
                        <Icon name="rotateCcw" className="size-3.5" strokeWidth={2.2} />
                        Reopen
                      </button>
                      <button
                        type="button"
                        className="icon-btn hover:bg-danger/12 hover:text-danger"
                        aria-label={`Delete ${item.title}`}
                        title="Delete"
                        onClick={() => removeReminder(item.id)}
                      >
                        <Icon name="trash" className="size-4" strokeWidth={2} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )
      )}

      <PushNotificationsCard />

      {dialog && (
        <ReminderDialog
          initial={dialog.mode === "edit" ? dialog.reminder : null}
          preselectLeadId={dialog.mode === "new" ? dialog.leadId : null}
          leads={leads}
          today={today}
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(null)}
        />
      )}
    </div>
  );
}

interface ReminderSectionProps {
  title: string;
  tone: "danger" | "accent" | "muted";
  items: ReminderListItem[];
  today: string;
  onComplete: (item: ReminderListItem) => void;
  onSnooze: (item: ReminderListItem) => void;
  onEdit: (reminder: Reminder) => void;
  onDelete: (id: string) => void;
}

function ReminderSection({
  title,
  tone,
  items,
  today,
  onComplete,
  onSnooze,
  onEdit,
  onDelete,
}: ReminderSectionProps) {
  const dotClass =
    tone === "danger" ? "bg-danger" : tone === "accent" ? "bg-accent" : "bg-muted";
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={`size-2 rounded-full ${dotClass}`} />
        <h2 className="text-[1.0625rem]">{title}</h2>
        <span className="rounded-full bg-pill px-2 py-0.5 text-[0.75rem] leading-none font-bold text-text tabular-nums">
          {items.length}
        </span>
      </div>
      <ul className="space-y-3">
        {items.map((item) => (
          <ReminderCard
            key={item.key}
            item={item}
            today={today}
            onComplete={() => onComplete(item)}
            onSnooze={() => onSnooze(item)}
            onEdit={item.kind === "reminder" ? () => onEdit(item.reminder) : undefined}
            onDelete={item.kind === "reminder" ? () => onDelete(item.reminder.id) : undefined}
          />
        ))}
      </ul>
    </section>
  );
}

interface ReminderCardProps {
  item: ReminderListItem;
  today: string;
  onComplete: () => void;
  onSnooze: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}

function ReminderCard({ item, today, onComplete, onSnooze, onEdit, onDelete }: ReminderCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dueTone =
    item.bucket === "overdue"
      ? "border-danger/40 bg-danger/12 text-danger"
      : item.bucket === "today"
        ? "border-accent-text/40 bg-accent-soft text-accent-text"
        : "border-hairline bg-panel-subtle text-text";

  const title =
    item.kind === "reminder" ? item.reminder.title : `Follow up with ${titleOf(item.lead)}`;
  const lead = item.lead;
  const note = item.kind === "reminder" ? item.reminder.note : item.lead.notes;

  return (
    <li
      className="panel panel-interactive space-y-3 p-4 sm:p-5"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirmDelete) setConfirmDelete(false);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`chip tabular-nums ${dueTone}`}>
            <Icon name="clock" className="size-3.5" strokeWidth={2.2} />
            {formatDueLabel(item.dueDate, item.dueTime, today)}
          </span>
          <span className="chip border-hairline bg-input text-muted">
            {item.kind === "lead-follow-up" ? "Lead follow-up" : "Reminder"}
          </span>
        </div>
      </div>

      <div className="min-w-0 space-y-1">
        <h3 className="font-heading text-[1.125rem] leading-snug font-extrabold text-text wrap-anywhere">
          {title}
        </h3>
        {lead && item.kind === "reminder" && (
          <p className="text-[0.875rem] font-semibold text-accent-text">
            {titleOf(lead)}
            {lead.company && lead.company !== titleOf(lead) ? ` · ${lead.company}` : ""}
          </p>
        )}
        {item.kind === "lead-follow-up" && lead?.company && lead.company !== titleOf(lead) && (
          <p className="text-[0.875rem] font-medium text-muted">{lead.company}</p>
        )}
        {note && (
          <p className="line-clamp-3 text-[0.875rem] leading-relaxed whitespace-pre-line text-body">
            {note}
          </p>
        )}
      </div>

      {confirmDelete && onDelete && (
        <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-sm">
          <p className="font-bold text-text">Delete this reminder?</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn min-h-10 px-3 text-xs"
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid min-h-10 px-3 text-xs"
              onClick={onDelete}
            >
              Delete
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className="btn btn-primary min-h-10 px-3 text-xs" onClick={onComplete}>
            <Icon name="check" className="size-3.5" strokeWidth={2.5} />
            Done
          </button>
          <button type="button" className="btn min-h-10 px-2.5 text-xs" onClick={onSnooze}>
            +1d
          </button>
          {lead?.phone && (
            <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} className="btn min-h-10 px-2.5 text-xs">
              <Icon name="phone" className="size-3.5" strokeWidth={2.1} />
              Call
            </a>
          )}
        </div>

        <div className="-mr-1.5 flex shrink-0 items-center gap-0.5">
          {item.kind === "lead-follow-up" && (
            <a
              href="#/leads"
              className="btn btn-quiet min-h-10 px-2.5 text-xs"
            >
              Lead
              <Icon name="arrowRight" className="size-3.5" strokeWidth={2.1} />
            </a>
          )}
          {onEdit && (
            <button
              type="button"
              className="icon-btn"
              aria-label={`Edit ${title}`}
              title="Edit"
              onClick={onEdit}
            >
              <Icon name="pencil" className="size-4.5" strokeWidth={2} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="icon-btn hover:bg-danger/12 hover:text-danger"
              aria-label={`Delete ${title}`}
              title="Delete"
              onClick={() => setConfirmDelete(true)}
            >
              <Icon name="trash" className="size-4.5" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="panel flex flex-col items-center px-6 py-12 text-center">
      <span className="flex size-14 items-center justify-center rounded-[18px] border border-hairline bg-panel-subtle text-muted">
        <Icon name="bell" className="size-6" strokeWidth={2} />
      </span>
      <h2 className="mt-4">{title}</h2>
      <p className="mt-1.5 max-w-[22rem] text-[0.9375rem] text-muted">{body}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

interface ReminderDialogProps {
  initial: Reminder | null;
  preselectLeadId: string | null;
  leads: readonly Lead[];
  today: string;
  onClose: () => void;
  onSaved: () => void;
}

function ReminderDialog({
  initial,
  preselectLeadId,
  leads,
  today,
  onClose,
  onSaved,
}: ReminderDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(
    initial?.title ??
      (preselectLeadId
        ? (() => {
            const match = leads.find((l) => l.id === preselectLeadId);
            return match ? `Follow up with ${titleOf(match)}` : "";
          })()
        : ""),
  );
  const [leadId, setLeadId] = useState(initial?.leadId ?? preselectLeadId ?? "");
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? addDays(today, 1));
  const [dueTime, setDueTime] = useState(initial?.dueTime ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [fieldErrors, setFieldErrors] = useState<{ title?: string; dueDate?: string; dueTime?: string; form?: string }>({});

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const errors: typeof fieldErrors = {};
    if (!title.trim()) errors.title = "Enter a reminder title.";
    if (!isValidDateString(dueDate)) errors.dueDate = "Choose a valid due date.";
    if (dueTime.trim() && !reminderTimeSchema.safeParse(dueTime.trim()).success) {
      errors.dueTime = "Use 24-hour HH:MM time.";
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    try {
      if (initial) {
        reminderStore.update(initial.id, {
          title: title.trim(),
          leadId: leadId || null,
          dueDate,
          dueTime: dueTime.trim() || null,
          note: note.trim(),
        });
      } else {
        reminderStore.add({
          title: title.trim(),
          leadId: leadId || null,
          dueDate,
          dueTime: dueTime.trim() || null,
          note: note.trim(),
        });
      }
      onSaved();
    } catch {
      setFieldErrors({ form: "Could not save reminder. Browser storage may be full or blocked." });
    }
  }

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="reminder-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="reminder-dialog-title">{initial ? "Edit reminder" : "New reminder"}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" className="size-5" />
          </button>
        </div>

        <label className="label block">
          <span>Title</span>
          <input
            type="text"
            className={`field mt-1.5 ${fieldErrors.title ? "border-danger" : ""}`}
            placeholder="Send quote or call back"
            value={title}
            maxLength={200}
            aria-invalid={Boolean(fieldErrors.title)}
            autoFocus
            onChange={(event) => {
              setTitle(event.target.value);
              setFieldErrors((prev) => ({ ...prev, title: undefined, form: undefined }));
            }}
          />
          {fieldErrors.title && (
            <span className="mt-1 block text-[0.8125rem] font-semibold text-danger">
              {fieldErrors.title}
            </span>
          )}
        </label>

        {leads.length > 0 && (
          <div className="space-y-1.5">
            <span aria-hidden="true" className="label">
              Lead (optional)
            </span>
            <PillSelect
              label="Lead"
              fill
              className="field field-pill"
              value={leadId}
              options={[
                { value: "", label: "No linked lead" },
                ...leads.map((lead) => ({ value: lead.id, label: titleOf(lead) })),
              ]}
              onChange={(value) => setLeadId(value)}
            />
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="label block">
            <span>Due date</span>
            <input
              type="date"
              className={`field mt-1.5 tabular-nums ${fieldErrors.dueDate ? "border-danger" : ""}`}
              value={dueDate}
              aria-invalid={Boolean(fieldErrors.dueDate)}
              onChange={(event) => {
                setDueDate(event.target.value);
                setFieldErrors((prev) => ({ ...prev, dueDate: undefined, form: undefined }));
              }}
            />
            {fieldErrors.dueDate && (
              <span className="mt-1 block text-[0.8125rem] font-semibold text-danger">
                {fieldErrors.dueDate}
              </span>
            )}
          </label>

          <label className="label block">
            <span>Time (optional)</span>
            <input
              type="time"
              className={`field mt-1.5 tabular-nums ${fieldErrors.dueTime ? "border-danger" : ""}`}
              value={dueTime}
              aria-invalid={Boolean(fieldErrors.dueTime)}
              onChange={(event) => {
                setDueTime(event.target.value);
                setFieldErrors((prev) => ({ ...prev, dueTime: undefined, form: undefined }));
              }}
            />
            {fieldErrors.dueTime && (
              <span className="mt-1 block text-[0.8125rem] font-semibold text-danger">
                {fieldErrors.dueTime}
              </span>
            )}
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { label: "Today", value: today },
            { label: "Tomorrow", value: addDays(today, 1) },
            { label: "+3 days", value: addDays(today, 3) },
            { label: "+1 week", value: addDays(today, 7) },
          ].map(({ label, value }) => (
            <button
              key={label}
              type="button"
              aria-pressed={dueDate === value}
              className="btn min-h-9 px-3 text-xs aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text"
              onClick={() => {
                setDueDate(value);
                setFieldErrors((prev) => ({ ...prev, dueDate: undefined }));
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="label block">
          <span>Note (optional)</span>
          <textarea
            className="field mt-1.5 min-h-22 rounded-[18px] py-3"
            placeholder="Add context for your follow-up"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>

        {fieldErrors.form && (
          <p role="alert" className="text-[0.875rem] font-semibold text-danger">
            {fieldErrors.form}
          </p>
        )}

        <div className="flex gap-3 pt-1">
          <button type="submit" className="btn btn-primary flex-1">
            <Icon name="check" className="size-4.5" strokeWidth={2.4} />
            {initial ? "Save changes" : "Add reminder"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Groundwork panel for Web Push subscriptions. Never claims notifications send when VAPID is absent. */
function PushNotificationsCard() {
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const supported = isPushSupported();
  const permission = notificationPermission();

  const [status, setStatus] = useState<PushStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [localMeta, setLocalMeta] = useState<LocalPushMeta | null>(() => loadLocalPushMeta(browserStorage));
  const [message, setMessage] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);

  useEffect(() => {
    if (!user || !sync || !token) {
      setStatus(null);
      return;
    }
    let active = true;
    setLoading(true);
    sync
      .getApi()
      .getPushStatus(token)
      .then((loaded) => {
        if (active) setStatus(loaded);
      })
      .catch(() => {
        if (active) setStatus(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, token]);

  async function enable() {
    if (!sync || !token) {
      setMessage({ tone: "info", text: "Sign in to store a push subscription for your account." });
      return;
    }
    setLoading(true);
    setMessage(null);
    const result = await subscribeToPush({
      vapidPublicKey: status?.vapidPublicKey ?? null,
      saveRemote: async (sub) => {
        await sync!.getApi().savePushSubscription(token, sub);
      },
      storage: browserStorage,
    });
    setLoading(false);
    if (result.status === "subscribed") {
      setLocalMeta(result.meta);
      setStatus((prev) => (prev ? { ...prev, subscriptionCount: prev.subscriptionCount + 1 } : prev));
      setMessage({ tone: "success", text: "Browser subscription saved." });
    } else {
      setMessage({
        tone: result.status === "error" || result.status === "denied" ? "error" : "info",
        text: result.message,
      });
    }
  }

  async function disable() {
    if (!sync || !token) return;
    setLoading(true);
    setMessage(null);
    const result = await unsubscribeFromPush({
      removeRemote: async (endpoint) => {
        await sync!.getApi().deletePushSubscription(token, endpoint);
      },
      storage: browserStorage,
    });
    setLoading(false);
    if (result.ok) {
      setLocalMeta(null);
      setStatus((prev) =>
        prev ? { ...prev, subscriptionCount: Math.max(0, prev.subscriptionCount - 1) } : prev,
      );
      setMessage({ tone: "info", text: "Push subscription removed for this device." });
    } else {
      setMessage({ tone: "error", text: result.message ?? "Could not turn off push notifications." });
    }
  }

  const configured = Boolean(status?.configured);

  return (
    <section
      aria-label="Push notifications"
      className="panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Icon name="bell" className="size-4.5 text-accent-text" strokeWidth={2.1} />
          <h2 className="text-[1rem]">Push notifications</h2>
          <span
            className={`chip ${
              configured
                ? "border-success/40 bg-success/12 text-success"
                : "border-hairline bg-panel-subtle text-muted"
            }`}
          >
            {configured ? "Ready" : "Sending off"}
          </span>
        </div>
        <p className="text-[0.875rem] leading-snug text-muted">
          {!supported
            ? "This browser does not support Web Push notifications. Reminders still work inside the app."
            : !user
              ? "Sign in when cloud sync is enabled to register this device. Push sending turns on once server VAPID keys are configured."
              : configured
                ? localMeta?.enabled
                  ? `Subscribed on this device (${localMeta.endpointHost}). Delivery turns on once scheduled sending is enabled.`
                  : "Server keys are configured. Save a push subscription for this device."
                : "Subscription storage is ready. Sending stays off until VAPID keys are added on the server."}
        </p>
        {permission === "denied" && (
          <p className="text-[0.8125rem] font-semibold text-warning">
            Notifications are currently blocked in your browser settings.
          </p>
        )}
        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={`text-[0.8125rem] font-semibold ${
              message.tone === "error"
                ? "text-danger"
                : message.tone === "success"
                  ? "text-success"
                  : "text-body"
            }`}
          >
            {message.text}
          </p>
        )}
      </div>

      {supported && user && configured && (
        <div className="shrink-0">
          {localMeta?.enabled ? (
            <button type="button" className="btn min-h-10 px-4 text-xs" disabled={loading} onClick={disable}>
              Turn off
            </button>
          ) : (
            <button type="button" className="btn min-h-10 px-4 text-xs" disabled={loading} onClick={enable}>
              Save device
            </button>
          )}
        </div>
      )}
    </section>
  );
}
