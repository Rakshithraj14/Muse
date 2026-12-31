import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./Icon";

export interface PillSelectOption<Value extends string> {
  value: Value;
  label: string;
  /** Optional Tailwind background class for this option's dot inside the menu. */
  dotClassName?: string;
}

interface PillSelectProps<Value extends string> {
  /** Read by screen readers. */
  label: string;
  options: ReadonlyArray<PillSelectOption<Value>>;
  value: Value;
  onChange: (value: Value) => void;
  /** Colours of the pill trigger. */
  className: string;
  dot?: boolean;
  /** Fills its column, like the other fields of a form. */
  fill?: boolean;
}

/** A pill trigger that opens a styled, keyboard-accessible listbox menu matching the app theme. */
export function PillSelect<Value extends string>(props: PillSelectProps<Value>) {
  const { label, options, value, onChange, className, dot = false, fill = false } = props;
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const selected = options[selectedIndex];

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const estimatedMenuHeight = Math.min(options.length * 46 + 16, 280);
    // Reserve space for the bottom floating navigation dock on small screens.
    const dockReserve = 96;
    const spaceBelow = window.innerHeight - rect.bottom - dockReserve;
    const spaceAbove = rect.top - 16;
    setOpenUpward(spaceBelow < estimatedMenuHeight && spaceAbove > spaceBelow);
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.focus();
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function openMenu(index: number) {
    if (options.length === 0) return;
    const clamped = Math.max(0, Math.min(index, options.length - 1));
    setActiveIndex(clamped);
    setOpen(true);
  }

  function closeMenu(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function selectOption(nextValue: Value) {
    onChange(nextValue);
    closeMenu(true);
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    // Once open, focus is in the menu, which handles its own keys.
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openMenu(selectedIndex);
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (options.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % options.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => (current - 1 + options.length) % options.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === "Tab") {
      // From the trigger, the browser then moves on to the control before or after it.
      closeMenu(true);
    } else if (/^\S$/u.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Like a native select: a letter goes to the next option that starts with it.
      const letter = event.key.toLowerCase();
      const next = options
        .map((_, step) => (activeIndex + 1 + step) % options.length)
        .find((index) => options[index]!.label.toLowerCase().startsWith(letter));
      if (next !== undefined) setActiveIndex(next);
    }
  }

  return (
    <div
      ref={rootRef}
      className={`relative max-w-full min-w-0 ${fill ? "flex" : "inline-flex"} ${open ? "z-40" : ""}`}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={selected ? `${label}: ${selected.label}` : label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? closeMenu(false) : openMenu(selectedIndex))}
        onKeyDown={handleTriggerKeyDown}
        className={`${fill ? "flex min-h-12 w-full" : "inline-flex min-h-11 font-bold"} min-w-0 cursor-pointer items-center gap-1.5 rounded-full border whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] ${className}`}
      >
        {dot && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />}
        <span className={`truncate ${fill ? "flex-1 text-left" : ""}`}>{selected?.label}</span>
        <Icon
          name="chevronDown"
          className={`size-3.5 shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          strokeWidth={2.4}
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          className={`fade absolute left-0 z-40 max-h-68 ${
            fill ? "w-full" : "min-w-[13rem] max-w-[min(18rem,calc(100vw-2rem))]"
          } overflow-y-auto rounded-[20px] border border-border bg-panel-elevated p-1.5 shadow-[var(--dock-shadow)] ${
            openUpward ? "bottom-[calc(100%+0.5rem)]" : "top-[calc(100%+0.5rem)]"
          }`}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            return (
              <button
                key={option.value}
                ref={(el) => {
                  optionRefs.current[index] = el;
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                tabIndex={index === activeIndex ? 0 : -1}
                onClick={() => selectOption(option.value)}
                className={`flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[14px] px-3.5 text-left font-sans text-[0.875rem] transition-[background-color,color] duration-120 focus-visible:outline-[2px] focus-visible:-outline-offset-2 focus-visible:outline-accent-text ${
                  isSelected
                    ? "bg-accent-soft font-bold text-accent-text"
                    : "font-semibold text-body hover:bg-pill hover:text-text focus-visible:bg-pill focus-visible:text-text"
                }`}
              >
                {dot && (
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${option.dotClassName ?? "bg-current"}`}
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {isSelected && (
                  <Icon
                    name="check"
                    className="size-4 shrink-0 text-accent-text"
                    strokeWidth={2.5}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
