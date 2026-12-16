"use client";

// Real mic button for dictate boxes, using the browser's built-in
// speech recognition (Web Speech API) where the phone supports it.
// Tap to start, tap again to stop; final transcript chunks append to
// the text box as you talk. Where it isn't supported, say so plainly
// and point at the keyboard mic instead of pretending.

import { useEffect, useRef, useState } from "react";

type RecognitionResult = {
  isFinal: boolean;
  0: { transcript: string };
};
type RecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
};
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as new () => Recognition) : null;
}

export function MicButton({
  onAppend,
  label = "Dictate",
}: {
  onAppend: (chunk: string) => void;
  label?: string;
}) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const appendRef = useRef(onAppend);
  appendRef.current = onAppend;

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
    return () => {
      recRef.current?.abort();
      recRef.current = null;
    };
  }, []);

  const stop = () => {
    recRef.current?.stop();
    setListening(false);
    setInterim("");
  };

  const start = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    setError(null);
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onresult = (e) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (!r) continue;
        const said = r[0].transcript.trim();
        if (!said) continue;
        if (r.isFinal) appendRef.current(said);
        else live = said;
      }
      setInterim(live);
    };
    rec.onerror = (e) => {
      setListening(false);
      setInterim("");
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setError("Mic permission was blocked. Allow the microphone for this site, or tap your keyboard's mic and talk.");
      } else if (e.error !== "aborted" && e.error !== "no-speech") {
        setError("Dictation stopped. Tap the mic to try again, or use your keyboard's mic.");
      }
    };
    rec.onend = () => {
      setListening(false);
      setInterim("");
      recRef.current = null;
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setError("Dictation couldn't start. Tap your keyboard's mic and talk instead.");
    }
  };

  if (supported === false) {
    return (
      <p className="text-xs muted" style={{ margin: 0 }}>
        🎙 This browser has no built-in dictation button — tap the box, then your keyboard&apos;s
        mic, and talk.
      </p>
    );
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: "0.25rem", maxWidth: "100%" }}>
      <button
        type="button"
        aria-label={listening ? `Stop dictating (${label})` : `Start dictating (${label})`}
        aria-pressed={listening}
        onClick={() => (listening ? stop() : start())}
        className={listening ? "btn-accent btn-metal-accent" : "btn-ghost"}
      >
        {listening ? "⏹ Listening… tap to stop" : "🎙 Tap and talk"}
      </button>
      {listening && (
        <span className="text-xs accent-text" aria-live="polite">
          {interim ? `“${interim}”` : "Listening — talk through the work."}
        </span>
      )}
      {error && (
        <span className="text-xs error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

// Append a dictated chunk to existing text with sane spacing.
export function appendDictated(prev: string, chunk: string): string {
  const said = chunk.trim();
  if (!said) return prev;
  if (!prev.trim()) return said;
  return /\s$/.test(prev) ? prev + said : `${prev} ${said}`;
}
