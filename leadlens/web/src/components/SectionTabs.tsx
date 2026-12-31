import { SpaceSwitcher } from "./team/SpaceSwitcher";

const SECTIONS = [
  { href: "#/leads", label: "Leads" },
  { href: "#/events", label: "Events" },
  { href: "#/analytics", label: "Stats" },
] as const;

/** The page title, next to its sister pages. All of them show the personal space. */
export function SectionTabs({ current }: { current: (typeof SECTIONS)[number]["label"] }) {
  return (
    <div className="space-y-4">
      <SpaceSwitcher showsPersonal />
      <div className="flex items-baseline gap-5">
      {SECTIONS.map(({ href, label }) =>
        label === current ? (
          <h1 key={label}>{label}</h1>
        ) : (
          <a
            key={label}
            href={href}
            className="-my-1.5 rounded-lg py-1.5 font-heading text-[2rem] leading-[1.06] font-extrabold tracking-[-0.03em] text-muted transition-colors duration-150 hover:text-text sm:text-[2.25rem]"
          >
            {label}
          </a>
        ),
      )}
      </div>
    </div>
  );
}
