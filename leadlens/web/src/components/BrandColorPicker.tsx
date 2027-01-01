import { BRAND_SWATCHES, DEFAULT_BRAND_COLOR, isValidHexColor } from "../core/card-theme";

interface BrandColorPickerProps {
  label?: string;
  value: string;
  fallbackColor?: string;
  error?: string;
  hint?: string;
  onChange: (hex: string) => void;
}

/** Accessible brand-colour selector with curated presets, native colour picker, and hex input. */
export function BrandColorPicker({
  label = "Company brand colour",
  value,
  fallbackColor = DEFAULT_BRAND_COLOR,
  error,
  hint = "Adapts your flipping visiting card front face, chips, traces, and QR accent.",
  onChange,
}: BrandColorPickerProps) {
  const effective = isValidHexColor(value)
    ? value.toLowerCase()
    : isValidHexColor(fallbackColor)
      ? fallbackColor.toLowerCase()
      : DEFAULT_BRAND_COLOR;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label">{label}</span>
        <span className="font-mono text-[0.75rem] font-semibold text-muted uppercase">{effective}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`${label} presets`}>
        {BRAND_SWATCHES.map((swatch) => {
          const selected = effective === swatch.value.toLowerCase();
          return (
            <button
              key={swatch.value}
              type="button"
              aria-label={`${swatch.label} (${swatch.value})`}
              aria-pressed={selected}
              title={swatch.label}
              onClick={() => onChange(swatch.value)}
              className={`size-9 cursor-pointer rounded-full border-2 transition-transform duration-150 hover:scale-105 active:scale-95 ${
                selected ? "border-text ring-2 ring-accent-text/45 ring-offset-2 ring-offset-panel" : "border-hairline"
              }`}
              style={{ backgroundColor: swatch.value }}
            />
          );
        })}

        <label className="relative inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-hairline bg-panel-subtle px-2.5 text-[0.75rem] font-bold text-text hover:border-border">
          <input
            type="color"
            aria-label={`Custom ${label.toLowerCase()}`}
            className="size-5 cursor-pointer appearance-none rounded-full border-0 bg-transparent p-0"
            value={effective}
            onChange={(event) => onChange(event.target.value.toLowerCase())}
          />
          <span>Custom</span>
        </label>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          aria-label={`${label} hex value`}
          className={`field min-h-11 max-w-44 font-mono text-[0.875rem] uppercase ${error ? "border-danger" : ""}`}
          value={value}
          placeholder={effective}
          aria-invalid={Boolean(error)}
          onChange={(event) => onChange(event.target.value.trim().toLowerCase())}
        />
        {value && (
          <button
            type="button"
            className="btn btn-quiet min-h-11 px-3 text-xs"
            onClick={() => onChange("")}
          >
            Reset
          </button>
        )}
      </div>

      {error ? (
        <p className="text-[0.8125rem] font-semibold text-danger">{error}</p>
      ) : (
        <p className="text-[0.8125rem] text-muted">{hint}</p>
      )}
    </div>
  );
}
