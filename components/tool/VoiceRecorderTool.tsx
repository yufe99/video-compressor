"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "@/lib/shipsite-events";

type RecorderState = "idle" | "recording" | "stopped" | "denied" | "unsupported";

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  for (const mime of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function formatTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const sec = totalSeconds % 60;
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

function drawLiveWaveform(canvas: HTMLCanvasElement, analyser: AnalyserNode, raf: number): number {
  const ctx = canvas.getContext("2d");
  if (!ctx) return raf;
  const width = canvas.width;
  const height = canvas.height;
  const data = new Uint8Array(analyser.frequencyBinCount);
  const render = () => {
    analyser.getByteTimeDomainData(data);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = "#1e3a5f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const slice = width / data.length;
    let x = 0;
    for (let i = 0; i < data.length; i++) {
      const v = data[i] / 128.0;
      const y = (v * height) / 2;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      x += slice;
    }
    ctx.lineTo(width, height / 2);
    ctx.stroke();
    return requestAnimationFrame(render);
  };
  return requestAnimationFrame(render);
}

function drawRecordedWaveform(canvas: HTMLCanvasElement, buffer: AudioBuffer) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  const channel = buffer.getChannelData(0);
  const bars = 64;
  const block = Math.floor(channel.length / bars);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#1e3a5f";
  const barWidth = width / bars;
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    for (let j = 0; j < block; j++) {
      const sample = Math.abs(channel[i * block + j] ?? 0);
      if (sample > peak) peak = sample;
    }
    const barHeight = Math.max(2, peak * height);
    ctx.fillRect(i * barWidth + 1, (height - barHeight) / 2, barWidth - 2, barHeight);
  }
}

export default function VoiceRecorderTool() {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [hasRecording, setHasRecording] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [durationLabel, setDurationLabel] = useState<string | null>(null);
  const [takeSeconds, setTakeSeconds] = useState(0);
  const [takeExt, setTakeExt] = useState("webm");
  const startingRef = useRef(false);
  const secondsRef = useRef(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const recordingUrlRef = useRef<string | null>(null);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);

  // Release the microphone and the audio context when the page goes away.
  useEffect(() => {
    return () => {
      stopTracks();
      stopLoop();
      stopTimer();
      audioCtxRef.current?.close().catch(() => undefined);
      if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    };
  }, [stopLoop, stopTimer, stopTracks]);

  const drawIdle = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#1e3a5f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, canvas.height / 2);
    ctx.lineTo(canvas.width, canvas.height / 2);
    ctx.stroke();
  }, []);

  useEffect(() => {
    drawIdle();
  }, [drawIdle, state]);

  const startRecording = useCallback(async () => {
    if (startingRef.current || recorderRef.current) return; // one take at a time
    startingRef.current = true;
    try {
      await startRecordingInner();
    } finally {
      startingRef.current = false;
    }
  }, []);

  const startRecordingInner = useCallback(async () => {
    const mime = pickMime();
    if (!mime && typeof MediaRecorder !== "undefined") {
      setState("unsupported");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setState("unsupported");
      return;
    }
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const url = URL.createObjectURL(blob);
        if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
        recordingUrlRef.current = url;
        setRecordingUrl(url);
        audioRef.current?.setAttribute("src", url);
        setHasRecording(true);
        setState("stopped");
        track("task_complete", { mime: recorder.mimeType });
        setTakeExt((recorder.mimeType || "").includes("mp4") ? "mp4" : (recorder.mimeType || "").includes("ogg") ? "ogg" : "webm");
        setTakeSeconds(secondsRef.current);
        stopTracks();
        // Draw the finished waveform from the decoded take.
        blob.arrayBuffer().then((arrayBuffer) => {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const audioContext = new AudioCtx();
          audioCtxRef.current = audioContext;
          audioContext.decodeAudioData(arrayBuffer).then((buffer) => {
            if (canvasRef.current) drawRecordedWaveform(canvasRef.current, buffer);
          }).catch(() => undefined);
        });
      };
      const canvas = canvasRef.current;
      if (canvas && streamRef.current) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const audioContext = new AudioCtx();
        audioCtxRef.current = audioContext;
        const source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        analyserRef.current = analyser;
        rafRef.current = drawLiveWaveform(canvas, analyser, 0);
      }
      recorder.start();
      // task_start at the moment the take actually starts, never on page load.
      track("task_start", { mime: recorder.mimeType });
      secondsRef.current = 0;
      setSeconds(0);
      setState("recording");
      timerRef.current = window.setInterval(() => {
        secondsRef.current += 1;
        setSeconds(secondsRef.current);
      }, 1000);
    } catch {
      setState("denied");
      setMessage("Microphone access was denied or unavailable. Allow the microphone in your browser settings and press record again.");
    }
  }, [stopTracks]);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
    recorderRef.current = null;
    stopLoop();
    stopTimer();
    analyserRef.current = null;
  }, [stopLoop, stopTimer]);

  const reset = useCallback(() => {
    if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    recordingUrlRef.current = null;
    chunksRef.current = [];
    setHasRecording(false);
    setTakeSeconds(0);
    setDurationLabel(null);
    setState("idle");
    setSeconds(0);
    audioRef.current?.removeAttribute("src");
    drawIdle();
  }, [drawIdle]);

  const handlePlay = useCallback(() => {
    const audio = audioRef.current;
    if (audio && hasRecording) {
      audio.play().catch(() => undefined);
      setDurationLabel(null);
      audio.ontimeupdate = () => {
        if (audio.duration && Number.isFinite(audio.duration)) {
          setDurationLabel(formatTime(Math.floor(audio.currentTime)) + " / " + formatTime(Math.floor(audio.duration)));
        }
      };
    }
  }, [hasRecording]);

  const handlePause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const fileName = `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${takeExt}`;
  const recordingName = hasRecording ? fileName : "";

  return (
    <section className="recorder" aria-label="Voice recorder">
      <div className="recorder-panel">
        <div className="recorder-row">
          <button
            type="button"
            className="btn btn-primary recorder-record"
            onClick={state === "recording" ? stopRecording : startRecording}
            disabled={state === "unsupported"}
          >
            {state === "recording" ? "Stop recording" : "Record"}
          </button>
          <span className="recorder-timer" aria-live="polite">
            {state === "recording" ? formatTime(seconds) : hasRecording ? formatTime(takeSeconds) : "0:00"}
          </span>
          {hasRecording ? (
            <button type="button" className="btn" onClick={reset}>
              Record again
            </button>
          ) : null}
        </div>
        <canvas
          ref={canvasRef}
          className="recorder-canvas"
          width={560}
          height={80}
          role="img"
          aria-label="Waveform of the recording"
        />
        <p className="recorder-note">
          {state === "denied"
            ? message
            : state === "unsupported"
              ? "This browser cannot record audio. Try the same page in a current Chrome, Firefox or Edge."
              : state === "recording"
                ? "Recording — the waveform draws while you speak."
                : hasRecording
                  ? "Take recorded. Play it back, then download the file."
                  : "Press record to start. The waveform draws while you speak."}
        </p>
        {hasRecording ? (
          <div className="recorder-result">
            <audio ref={audioRef} controls onPlay={handlePlay} onPause={handlePause} />
            <span className="recorder-duration" aria-live="polite">
              {durationLabel ?? "Take ready to play"}
            </span>
            <a
              className="btn btn-primary recorder-download"
              href={recordingUrl ?? undefined}
              download={recordingName}
              onClick={() => track("export", { format: "audio/webm" })}
            >
              Download
            </a>
          </div>
        ) : null}
      </div>
    </section>
  );
}
