"use client";

// Real mic button for dictate boxes, using the browser's built-in
// speech recognition (Web Speech API) where the phone supports it.
// Tap to start, tap again to stop; transcript appends to the text box
// as you talk. Samsung/Chrome quirk: recognition often ends early
// with only interim (not final) results, or a silent no-speech end —
// so interim words are committed on end, early ends restart while the
// user still wants to talk, and an empty result says so out loud
// instead of failing silently.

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

const MAX_RESTARTS = 5;

export function MicButton({
  onAppend,
  onStop,
  label = "Dictate",
}: {
  onAppend: (chunk: string) => void;
  // Fires once when dictation ends. manual = the user tapped stop
  // (field notes auto-save then); a silent timeout end is not manual.
  onStop?: (info: { gotWords: boolean; manual: boolean }) => void;
  label?: string;
}) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const appendRef = useRef(onAppend);
  appendRef.current = onAppend;
  const onStopRef = useRef(onStop);
  onStopRef.current = onStop;
  const manualStopRef = useRef(false);
  const stopFiredRef = useRef(false);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wantRef = useRef(false); // user intent: still wants to talk
  const interimRef = useRef("");
  const gotWordsRef = useRef(false);
  const restartsRef = useRef(0);
  const fatalRef = useRef(false);

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
    return () => {
      wantRef.current = false;
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      recRef.current?.abort();
      recRef.current = null;
    };
  }, []);

  const commitInterim = () => {
    const said = interimRef.current.trim();
    if (said) {
      appendRef.current(said);
      gotWordsRef.current = true;
    }
    interimRef.current = "";
    setInterim("");
  };

  const fireStop = () => {
    if (stopFiredRef.current) return;
    stopFiredRef.current = true;
    if (stopTimerRef.current) {
      clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    onStopRef.current?.({ gotWords: gotWordsRef.current, manual: manualStopRef.current });
  };

  const finish = () => {
    commitInterim();
    wantRef.current = false;
    setListening(false);
    recRef.current = null;
    if (!gotWordsRef.current && !fatalRef.current) {
      setError("Didn't catch that — no words came through. Tap the mic and talk right away, or use your keyboard's mic.");
    }
    fireStop();
  };

  const launch = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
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
        if (r.isFinal) {
          appendRef.current(said);
          gotWordsRef.current = true;
          interimRef.current = "";
        } else {
          live = said;
        }
      }
      interimRef.current = live;
      setInterim(live);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        fatalRef.current = true;
        wantRef.current = false;
        setError("Mic permission was blocked. Allow the microphone for this site in your browser settings, or tap your keyboard's mic and talk.");
      } else if (e.error === "audio-capture") {
        fatalRef.current = true;
        wantRef.current = false;
        setError("No microphone found. Check the phone mic, or type it in.");
      } else if (e.error === "network") {
        fatalRef.current = true;
        wantRef.current = false;
        setError("Dictation needs internet on this phone and it dropped. Reconnect and tap the mic again, or use your keyboard's mic.");
      }
      // no-speech / aborted: onend decides restart vs finish.
    };
    rec.onend = () => {
      if (recRef.current !== rec) return;
      if (wantRef.current && !fatalRef.current && restartsRef.current < MAX_RESTARTS) {
        restartsRef.current += 1;
        commitInterim();
        launch();
        return;
      }
      finish();
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      fatalRef.current = true;
      wantRef.current = false;
      setListening(false);
      setError("Dictation couldn't start. Tap your keyboard's mic and talk instead.");
    }
  };

  const start = () => {
    setError(null);
    manualStopRef.current = false;
    stopFiredRef.current = false;
    gotWordsRef.current = false;
    fatalRef.current = false;
    restartsRef.current = 0;
    interimRef.current = "";
    wantRef.current = true;
    launch();
  };

  const stop = () => {
    // Don't fire onStop yet: final transcript chunks can still land
    // after stop() and before onend. finish() fires it once every
    // word is in the box; the timer is a fallback if onend never comes.
    manualStopRef.current = true;
    wantRef.current = false;
    try {
      recRef.current?.stop();
    } catch {
      /* already ended */
    }
    setListening(false);
    stopTimerRef.current = setTimeout(() => {
      commitInterim();
      if (!gotWordsRef.current && !fatalRef.current) {
        setError("Didn't catch that — no words came through. Tap the mic and talk right away, or use your keyboard's mic.");
      }
      fireStop();
    }, 1500);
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
        <span className="text-xs ok-text" aria-live="polite">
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
