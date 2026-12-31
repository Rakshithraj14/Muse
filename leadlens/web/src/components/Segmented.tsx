interface SegmentedProps<Value extends string> {
  /** Read by screen readers; also groups the radio buttons. */
  label: string;
  options: ReadonlyArray<{ value: Value; label: string }>;
  value: Value;
  onChange: (value: Value) => void;
}

/** One choice out of a few. Real radio buttons underneath, so the arrow keys work. */
export function Segmented<Value extends string>(props: SegmentedProps<Value>) {
  const { label, options, value, onChange } = props;
  return (
    <fieldset className="flex rounded-xl border border-hairline bg-input p-1">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className="relative flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[9px] px-2 text-center text-[0.9375rem] font-medium text-muted transition-colors hover:text-text has-checked:bg-pill has-checked:font-bold has-checked:text-text has-focus-visible:outline-2 has-focus-visible:outline-accent-text"
        >
          <input
            type="radio"
            name={label}
            className="sr-only"
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
