import { Icon, type IconName } from "./Icon";

interface SegmentedProps<Value extends string> {
  /** Read by screen readers; also groups the radio buttons. */
  label: string;
  options: ReadonlyArray<{ value: Value; label: string; icon?: IconName }>;
  value: Value;
  onChange: (value: Value) => void;
}

/** One choice out of a few. Real radio buttons underneath, so the arrow keys work. */
export function Segmented<Value extends string>(props: SegmentedProps<Value>) {
  const { label, options, value, onChange } = props;
  return (
    <fieldset className="flex gap-1 rounded-full border border-hairline bg-input p-1.5">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className="relative flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-center text-[0.875rem] font-semibold text-muted transition-[background-color,color,box-shadow] duration-150 hover:text-text has-checked:bg-thumb has-checked:font-bold has-checked:text-text has-checked:shadow-(--thumb-shadow) has-focus-visible:outline-2 has-focus-visible:outline-accent-text"
        >
          <input
            type="radio"
            name={label}
            className="sr-only"
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {option.icon && <Icon name={option.icon} className="size-4 shrink-0" strokeWidth={2} />}
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
