import { useEffect, useId, useRef, type CSSProperties } from "react";
import { useDictation } from "../speech";
import { Icon } from "./Icon";

interface NotesFieldProps {
  value: string;
  onChange: (notes: string) => void;
  className?: string;
  style?: CSSProperties | undefined;
}

/** Notes that can be typed or spoken. Spoken words appear as they are heard. */
export function NotesField({ value, onChange, className = "", style }: NotesFieldProps) {
  const id = useId();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const { listening, message, start, stop, cancel } = useDictation(onChange);

  // Keeps the newest words in view.
  useEffect(() => {
    if (listening && textRef.current) textRef.current.scrollTop = textRef.current.scrollHeight;
  }, [listening, value]);

  return (
    <div className={className} style={style}>
      <label htmlFor={id} className="label">
        Notes
      </label>
      <div
        className={`mt-1.5 rounded-[18px] border bg-input transition-[border-color,box-shadow] duration-150 focus-within:border-accent-text focus-within:shadow-[0_0_0_3px_var(--accent-ring)] ${
          listening ? "border-accent-text" : "border-border hover:border-muted"
        }`}
      >
        <textarea
          ref={textRef}
          id={id}
          className="block w-full resize-none bg-transparent px-4 pt-3 text-base font-medium text-text outline-none placeholder:font-normal placeholder:text-muted/80 sm:text-[0.9375rem]"
          rows={3}
          placeholder="Met at booth 14, send pricing..."
          aria-describedby={`${id}-about`}
          value={value}
          onChange={(event) => {
            // Typed changes would be overwritten by the next words heard.
            cancel();
            onChange(event.target.value);
          }}
        />
        <div className="flex items-center justify-between gap-3 py-1.5 pr-1.5 pl-4">
          <p role="status" className="flex items-center gap-2.5 text-[0.8125rem] font-semibold">
            {listening ? (
              <>
                <span aria-hidden="true" className="voice-bars text-accent-text">
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
                <span className="text-text">Listening. Tap to stop.</span>
              </>
            ) : (
              <span className="text-muted">Tap the mic and speak</span>
            )}
          </p>
          <button
            type="button"
            className={`inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.92] ${
              listening
                ? "bg-accent text-on-accent hover:bg-accent-hover"
                : "bg-pill text-accent-text hover:bg-accent-soft"
            }`}
            aria-label={listening ? "Stop voice note" : "Speak a note"}
            onClick={() => (listening ? stop() : start(value))}
          >
            <Icon name={listening ? "stop" : "mic"} className="size-5" strokeWidth={2} />
          </button>
        </div>
      </div>
      {message && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-[0.8125rem] font-semibold text-warning">
          <Icon name="alertCircle" className="mt-0.5 size-4" strokeWidth={2} />
          {message}
        </p>
      )}
      <p id={`${id}-about`} className="mt-2 text-[0.75rem] leading-relaxed text-muted">
        Speech becomes text through your browser, which may send the audio to its own service.
        LeadLens never records or keeps it.
      </p>
    </div>
  );
}
