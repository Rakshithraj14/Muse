import { Icon } from "./Icon";

interface PillSelectProps<Value extends string> {
  /** Read by screen readers. */
  label: string;
  options: ReadonlyArray<{ value: Value; label: string }>;
  value: Value;
  onChange: (value: Value) => void;
  /** Colours of the pill. */
  className: string;
  dot?: boolean;
}

/** A pill that opens the device's own list of choices: a real select lies on top of it. */
export function PillSelect<Value extends string>(props: PillSelectProps<Value>) {
  const { label, options, value, onChange, className, dot = false } = props;
  return (
    <span
      className={`relative inline-flex min-w-0 items-center gap-1.5 rounded-full border font-bold whitespace-nowrap transition-[background-color,border-color,color] duration-150 has-focus-visible:outline-[2.5px] has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-text ${className}`}
    >
      {dot && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />}
      <span aria-hidden="true" className="truncate">
        {options.find((option) => option.value === value)?.label}
      </span>
      <Icon name="chevronDown" className="size-3.5" strokeWidth={2.4} />
      <select
        aria-label={label}
        className="absolute inset-x-0 -inset-y-1.5 w-full cursor-pointer text-base opacity-0"
        value={value}
        onChange={(event) => onChange(event.target.value as Value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
