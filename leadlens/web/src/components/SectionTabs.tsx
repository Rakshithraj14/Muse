import { buildReminderLists } from "../core/reminders";
import { useLeads } from "../leads";
import { useReminders } from "../reminders";
import { SpaceSwitcher } from "./team/SpaceSwitcher";

const SECTIONS = [
  { href: "#/leads", label: "Leads" },
  { href: "#/reminders", label: "Reminders" },
  { href: "#/events", label: "Events" },
  { href: "#/analytics", label: "Stats" },
] as const;

/** The page title, next to its sister pages. All of them show the personal space. */
export function SectionTabs({ current }: { current: (typeof SECTIONS)[number]["label"] }) {
  const leads = useLeads();
  const reminders = useReminders();
  const overdueCount = buildReminderLists(reminders, leads).counts.overdue;

  return (
    <div className="space-y-4">
      <SpaceSwitcher showsPersonal />
      <div className="-mx-4 flex [scrollbar-width:none] items-baseline gap-3.5 overflow-x-auto px-4 sm:mx-0 sm:gap-5 sm:px-0">
        {SECTIONS.map(({ href, label }) => {
          const badge = label === "Reminders" && overdueCount > 0 ? overdueCount : 0;
          return label === current ? (
            <h1
              key={label}
              className="inline-flex shrink-0 items-center gap-1.5 text-[1.55rem] leading-[1.08] whitespace-nowrap sm:text-[2.1rem]"
            >
              <span>{label}</span>
              {badge > 0 && (
                <span
                  aria-label={`${badge} overdue`}
                  className="inline-flex min-w-5.5 items-center justify-center rounded-full bg-danger px-1.5 py-0.5 font-sans text-[0.7rem] leading-none font-extrabold text-[#fff] tabular-nums"
                >
                  {badge}
                </span>
              )}
            </h1>
          ) : (
            <a
              key={label}
              href={href}
              className="-my-1.5 inline-flex shrink-0 items-center gap-1.5 rounded-lg py-1.5 font-heading text-[1.55rem] leading-[1.08] font-extrabold tracking-[-0.03em] whitespace-nowrap text-muted transition-colors duration-150 hover:text-text sm:text-[2.1rem]"
            >
              <span>{label}</span>
              {badge > 0 && (
                <span
                  aria-label={`${badge} overdue`}
                  className="inline-flex min-w-5 items-center justify-center rounded-full bg-danger/16 px-1.5 py-0.5 font-sans text-[0.6875rem] leading-none font-extrabold text-danger tabular-nums"
                >
                  {badge}
                </span>
              )}
            </a>
          );
        })}
      </div>
    </div>
  );
}
