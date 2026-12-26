/* just 2 buttons, enough */

import { useEffect, useRef, useState } from "react";
import { listenAudio, sendAudio } from "./audio";
import { FRAME_BYTES as MAX_BYTES } from "./ofdm";
import "./App.css";

type Mode = "idle" | "sending" | "starting" | "listening";

function App() {
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<Mode>("idle");
  const [status, setStatus] = useState("");
  const action = useRef<AbortController | null>(null);
  const payload = new TextEncoder().encode(text);
  const tooLong = payload.length > MAX_BYTES;
  const receiving = mode === "listening" || mode === "starting";

  useEffect(() => () => action.current?.abort(), []);

  async function run(direction: "send" | "receive") {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setMode(direction === "send" ? "sending" : "starting");
    setStatus("");

    try {
      if (direction === "send") {
        await sendAudio(payload, controller.signal);
        setStatus(controller.signal.aborted ? "Stopped." : "Played.");
      } else {
        await listenAudio(controller.signal, setMessage, () =>
          setMode("listening"),
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus(
          error instanceof Error && error.name === "NotAllowedError"
            ? "Microphone permission denied."
            : error instanceof Error
              ? error.message
              : "Could not start audio.",
        );
      }
    } finally {
      action.current = null;
      setMode("idle");
    }
  }

  return (
    <main className="shell">
      <h1>klang</h1>

      <section aria-labelledby="send-title">
        <div className="row">
          <h2 id="send-title">
            <label htmlFor="message">Message</label>
          </h2>
          <span className={tooLong ? "count over" : "count"}>
            {payload.length}/{MAX_BYTES} bytes
          </span>
        </div>
        <textarea
          id="message"
          placeholder="Say something"
          rows={3}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-invalid={tooLong}
        />
        <button
          className="primary"
          type="button"
          disabled={
            receiving || (mode === "idle" && (!payload.length || tooLong))
          }
          onClick={() =>
            mode === "sending" ? action.current?.abort() : void run("send")
          }
        >
          {mode === "sending" ? "Stop sending" : "Send"}
        </button>
      </section>

      <section className="receive" aria-labelledby="receive-title">
        <div className="row">
          <h2 id="receive-title">Received</h2>
          <button
            type="button"
            disabled={mode === "sending"}
            onClick={() =>
              receiving ? action.current?.abort() : void run("receive")
            }
          >
            {receiving ? "Stop listening" : "Listen"}
          </button>
        </div>
        <p className={message ? "received" : "empty"} aria-live="polite">
          {message ||
            (mode === "listening"
              ? "Listening…"
              : mode === "starting"
                ? "Opening microphone…"
                : "Nothing yet")}
        </p>
      </section>
      <p className="status" role="status">
        {status}
      </p>
    </main>
  );
}

export default App;
