/** The part of a speech result that is used here. */
export interface SpeechPart {
  transcript: string;
}

/**
 * The words heard so far. Chrome on Android repeats a sentence from its start in each new
 * result ("send", "send pricing"), so a result that continues the one before replaces it.
 */
export function joinSpeech(parts: readonly SpeechPart[]): string {
  const sentences: string[] = [];
  for (const { transcript } of parts) {
    const text = transcript.trim().replace(/\s+/g, " ");
    if (!text) continue;
    const previous = sentences.at(-1)?.toLowerCase();
    const continues =
      previous !== undefined && `${text.toLowerCase()} `.startsWith(`${previous} `);
    if (continues) sentences[sentences.length - 1] = text;
    else sentences.push(text);
  }
  return sentences.join(" ");
}

/** Puts dictated words after what is already in the notes. */
export function appendSpeech(notes: string, speech: string): string {
  if (!speech) return notes;
  if (!notes || /\s$/.test(notes)) return notes + speech;
  return `${notes} ${speech}`;
}

/** What to tell the user, or "" when nothing is wrong. */
export function speechErrorMessage(error: string): string {
  switch (error) {
    case "aborted":
    case "no-speech":
      return "";
    case "not-allowed":
      return "Microphone access is blocked. Allow it in your browser's site settings, then try again.";
    case "service-not-allowed":
      return "This browser does not allow voice notes here. Type your notes, or use the mic on your keyboard.";
    case "audio-capture":
      return "No microphone was found. Check that one is connected and not in use.";
    case "network":
      return "Your browser's speech service could not be reached. Check your connection and try again.";
    default:
      return "Voice notes stopped unexpectedly. What was heard so far is kept.";
  }
}

export const SPEECH_UNSUPPORTED =
  "This browser cannot turn speech into text. Type your notes, use the mic on your keyboard, or open LeadLens in Chrome, Edge or Safari.";
