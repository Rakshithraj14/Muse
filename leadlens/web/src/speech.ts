import { useEffect, useRef, useState } from "react";
import {
  appendSpeech,
  joinSpeech,
  speechErrorMessage,
  SPEECH_UNSUPPORTED,
  type SpeechPart,
} from "./core/dictation";

/** The parts of the Web Speech API used here; not in the TypeScript DOM types. */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<SpeechPart>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

const LANGUAGE = "en-IN";

/** Browsers stop by themselves after a pause. After this many silent rounds, so do we. */
const MAX_SILENT_ROUNDS = 2;

/** Ends the dictation that is under way anywhere in the app: two at once would share the words. */
let endCurrent: (() => void) | null = null;

export interface Dictation {
  listening: boolean;
  /** A problem to show, or "". */
  message: string;
  start: (notes: string) => void;
  /** Finishes the sentence that is being heard. */
  stop: () => void;
  /** Ends at once, for when the user starts typing. */
  cancel: () => void;
}

/** Turns speech into text with the browser's own service, and passes on the notes as they grow. */
export function useDictation(onNotes: (notes: string) => void): Dictation {
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState("");
  const session = useRef<{ recognition: Recognition; wanted: boolean } | null>(null);
  const latestOnNotes = useRef(onNotes);
  useEffect(() => {
    latestOnNotes.current = onNotes;
  });

  function cancel() {
    const current = session.current;
    session.current = null;
    current?.recognition.abort();
    setListening(false);
  }

  useEffect(
    () => () => {
      const current = session.current;
      session.current = null;
      current?.recognition.abort();
    },
    [],
  );

  function start(initial: string) {
    cancel();
    endCurrent?.();
    endCurrent = cancel;
    setMessage("");
    const { SpeechRecognition, webkitSpeechRecognition } = window as {
      SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition;
    };
    const RecognitionClass = SpeechRecognition ?? webkitSpeechRecognition;
    if (!RecognitionClass) {
      setMessage(SPEECH_UNSUPPORTED);
      return;
    }

    const recognition = new RecognitionClass();
    const current = { recognition, wanted: true };
    let base = initial;
    let notes = initial;
    let silentRounds = 0;
    let heard = false;

    recognition.lang = LANGUAGE;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      if (session.current !== current) return;
      const speech = joinSpeech(Array.from(results, (result) => result[0]!));
      if (speech) heard = true;
      notes = appendSpeech(base, speech);
      latestOnNotes.current(notes);
    };
    recognition.onerror = ({ error }) => {
      if (session.current !== current) return;
      const problem = speechErrorMessage(error);
      if (!problem) return;
      current.wanted = false;
      setMessage(problem);
    };
    recognition.onend = () => {
      if (session.current !== current) return;
      silentRounds = heard ? 0 : silentRounds + 1;
      if (current.wanted && silentRounds < MAX_SILENT_ROUNDS) {
        // The next round starts with empty results, so the words so far become the base.
        base = notes;
        heard = false;
        try {
          recognition.start();
          return;
        } catch {
          // Ends below; the words so far are kept.
        }
      }
      if (current.wanted && notes === initial) setMessage("Nothing was heard. Tap the mic to try again.");
      session.current = null;
      setListening(false);
    };

    session.current = current;
    try {
      recognition.start();
      setListening(true);
    } catch {
      session.current = null;
      setMessage(speechErrorMessage("start-failed"));
    }
  }

  function stop() {
    if (!session.current) return;
    session.current.wanted = false;
    // The last words still arrive after this.
    session.current.recognition.stop();
    setListening(false);
  }

  return { listening, message, start, stop, cancel };
}
