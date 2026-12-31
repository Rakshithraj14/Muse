import { useRef, useState, type ChangeEvent } from "react";
import { photoFromFile, type Photo } from "../photo";
import { Icon } from "./Icon";

interface PhotoPickerProps {
  label: string;
  primary?: boolean;
  size?: "default" | "lg";
  className?: string;
  onPick: (photo: Photo) => void;
  /** When provided, the parent renders the error so button rows stay evenly aligned. */
  onError?: (message: string) => void;
}

/** Button that opens an image file. On phones the browser also offers its own camera app. */
export function PhotoPicker({
  label,
  primary = false,
  size = "default",
  className = "flex-1",
  onPick,
  onError,
}: PhotoPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError("");
    onError?.("");
    setLoading(true);
    try {
      const photo = await photoFromFile(file);
      // Skip the result if the user has moved to another screen meanwhile.
      if (inputRef.current) onPick(photo);
    } catch {
      const message = "This file could not be opened as an image. Try a JPEG or PNG.";
      if (onError) onError(message);
      else setError(message);
    } finally {
      if (inputRef.current) setLoading(false);
      // Lets the same file be picked again.
      input.value = "";
    }
  }

  return (
    <div className={className}>
      <button
        type="button"
        className={`btn w-full ${size === "lg" ? "min-h-14 text-[1rem]" : ""} ${primary ? "btn-primary" : ""}`}
        disabled={loading}
        onClick={() => inputRef.current?.click()}
      >
        <Icon name="image" />
        {loading ? "Opening..." : label}
      </button>
      <input ref={inputRef} type="file" accept="image/*" hidden onChange={pick} />
      {error && !onError && (
        <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-danger">
          <Icon name="alertCircle" className="size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
