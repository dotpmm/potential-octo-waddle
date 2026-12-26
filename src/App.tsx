/* just 2 buttons, enough */

import { useEffect, useRef, useState } from "react";
import { listenAudio, sendAudio, type ReceiveDiagnostics, type TransferStats } from "./audio";
import { FRAME_BYTES as MAX_BYTES, type Band } from "./ofdm";
import "./App.css";

type Mode = "idle" | "sending" | "starting" | "listening";

function formatTransfer({ bytes, seconds }: TransferStats) {
  const bps = Math.round((bytes * 8) / seconds);
  return `${bps.toLocaleString()} bps · ${bytes} bytes in ${seconds.toFixed(3)} s`;
}

function App() {
  const [text, setText] = useState("");
  const [sent, setSent] = useState<TransferStats | null>(null);
  const [received, setReceived] = useState<{ text: string; stats: TransferStats } | null>(null);
  const [mode, setMode] = useState<Mode>("idle");
  const [band, setBand] = useState<Band>("standard");
  const [status, setStatus] = useState("");
  const [diagnostics, setDiagnostics] = useState<ReceiveDiagnostics | null>(null);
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
        const stats = await sendAudio(payload, controller.signal, band);
        if (!controller.signal.aborted) setSent(stats);
        setStatus(controller.signal.aborted ? "Stopped." : "Played.");
      } else {
        setDiagnostics(null);
        await listenAudio(
          controller.signal,
          band,
          (text, stats) => setReceived({ text, stats }),
          () => setMode("listening"),
          setDiagnostics,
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

      <div className="band-control">
        <label htmlFor="band">Frequency band</label>
        <select
          id="band"
          value={band}
          disabled={mode !== "idle"}
          aria-describedby="band-help"
          onChange={(event) => setBand(event.target.value === "quiet" ? "quiet" : "standard")}
        >
          <option value="standard">Standard · 6–8.2 kHz</option>
          <option value="quiet">Quiet · 18–20.2 kHz</option>
        </select>
        <p id="band-help">Select the same band on both devices.</p>
      </div>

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
        <div className="transfer-stats" role="status">
          {sent && `Last send · ${formatTransfer(sent)}`}
        </div>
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
        <p className={received?.text ? "received" : "empty"} aria-live="polite">
          {received?.text ||
            (mode === "listening"
              ? "Listening…"
              : mode === "starting"
                ? "Opening microphone…"
                : "Nothing yet")}
        </p>
        <div className="transfer-stats" role="status">
          {received && `Last receive · ${formatTransfer(received.stats)}`}
        </div>
        {diagnostics && (
          <details className="transfer-stats">
            <summary>Receiver diagnostics</summary>
            <ul>
              <li>Audio input · {diagnostics.sampleRate / 1_000} kHz</li>
              <li>Peak in modem band · {diagnostics.peakDb === null ? "Silence" : `${diagnostics.peakDb} dBFS`}</li>
              <li>Best chirp match · {diagnostics.bestChirpMatch.toFixed(2)}</li>
              <li>Chirps detected · {diagnostics.chirps}</li>
              <li>Headers rejected · {diagnostics.rejectedHeaders}</li>
              <li>Payloads rejected · {diagnostics.rejectedPayloads}</li>
              <li>Codewords corrected in decoded messages · {diagnostics.correctedCodewords}</li>
              <li>Messages decoded · {diagnostics.decoded}</li>
            </ul>
          </details>
        )}
      </section>
      <p className="status" role="status">
        {status}
      </p>
    </main>
  );
}

export default App;
