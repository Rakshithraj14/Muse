import { useRef, useState, type ChangeEvent } from "react";
import { photoFromFile, type Photo } from "../photo";
import { Icon } from "./Icon";

interface PhotoPickerProps {
  label: string;
  primary?: boolean;
  onPick: (photo: Photo) => void;
}

/** Button that opens an image file. On phones the browser also offers its own camera app. */
export function PhotoPicker({ label, primary = false, onPick }: PhotoPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError("");
    try {
      const photo = await photoFromFile(file);
      // Skip the result if the user has moved to another screen meanwhile.
      if (inputRef.current) onPick(photo);
    } catch {
      setError("This file could not be opened as an image. Try a JPEG or PNG.");
    } finally {
      // Lets the same file be picked again.
      input.value = "";
    }
  }

  return (
    <div className="flex-1">
      <button
        type="button"
        className={`btn w-full ${primary ? "btn-primary" : ""}`}
        onClick={() => inputRef.current?.click()}
      >
        <Icon name="image" />
        {label}
      </button>
      <input ref={inputRef} type="file" accept="image/*" hidden onChange={pick} />
      {error && (
        <p role="alert" className="mt-2 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
