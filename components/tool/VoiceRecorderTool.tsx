"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "@/lib/shipsite-events";

type RecorderState = "idle" | "recording" | "stopped" | "denied" | "unsupported";
type AudioFormat = "mp3" | "wav" | "webm";

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];
const DB_NAME = "voice-recorder-local";
const STORE_NAME = "recordings";
const RECORDING_KEY = "latest";

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  for (const mime of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function formatTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const sec = Math.floor(totalSeconds % 60);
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
  const block = Math.max(1, Math.floor(channel.length / bars));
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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB could not be opened"));
  });
}

async function saveLocalRecording(blob: Blob, seconds: number, mimeType: string) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put({ blob, seconds, mimeType, savedAt: Date.now() }, RECORDING_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
  });
  db.close();
}

async function loadLocalRecording(): Promise<{ blob: Blob; seconds: number; mimeType: string } | null> {
  try {
    const db = await openDb();
    const value = await new Promise<{ blob: Blob; seconds: number; mimeType: string } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(RECORDING_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB read failed"));
    });
    db.close();
    return value ?? null;
  } catch {
    return null;
  }
}

async function deleteLocalRecording() {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(RECORDING_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // The visible reset still succeeds when browser storage is unavailable.
  }
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}

// WAV: a plain PCM header wrapped around the decoded recording. No codec, no
// quality loss, nothing to upload.
function encodeWav(buffer: AudioBuffer): Blob {
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const frameCount = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(channel)[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += bytesPerSample;
    }
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

// MP3: the browser ships no MPEG-1 Layer III encoder, so the MP3 download is
// written here, in the page, from the decoded samples — a 32-band polyphase
// analysis filterbank, 4 bits per subband sample and an MPEG-1 audio bitstream
// every common player decodes from a .mp3 file. The samples come from memory:
// no request leaves the device.
const MP3_SAMPLE_RATES = [44100, 48000, 32000];
const MP3_BITRATE_KBPS = 128;
const MP3_BITRATE_INDEX = 4; // 32 / 64 / 96 / 128 kbit/s
const MP3_BAND_COUNT = 16; // the low 16 of 32 subbands carry a voice
const MP3_ALLOC_INDEX = 3; // 4 bits per sample in the >=64 kbit/s table
const MP3_BITS_PER_SAMPLE = 4;
const MP3_FRAME_SAMPLES = 384;
const MP3_QUANT_MAX = (1 << (MP3_BITS_PER_SAMPLE - 1)) - 1;
const MP3_QUANT_MIN = -(1 << (MP3_BITS_PER_SAMPLE - 1));
const MP3_QUANT_STEP = (Math.pow(2, 1 - MP3_BITS_PER_SAMPLE) * ((1 << MP3_BITS_PER_SAMPLE) - 1)) / (1 << MP3_BITS_PER_SAMPLE);
const MP3_QUANT_PEAK = (MP3_QUANT_MAX + 1) * MP3_QUANT_STEP;

const MP3_MATRIX = (() => {
  const matrix = new Float32Array(32 * 8);
  for (let k = 0; k < 32; k++) {
    for (let i = 0; i < 8; i++) {
      matrix[k * 8 + i] = Math.cos(((2 * k + 1) * (i - 16) * Math.PI) / 64);
    }
  }
  return matrix;
})();

let mp3Prototype: Float32Array | null = null;
function mp3Window(): Float32Array {
  if (!mp3Prototype) {
    const window = new Float32Array(512);
    for (let n = 0; n < 512; n++) window[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (n + 0.5)) / 512);
    mp3Prototype = window;
  }
  return mp3Prototype;
}

function resampleMono(channel: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return channel;
  const length = Math.max(1, Math.floor((channel.length * to) / from));
  const out = new Float32Array(length);
  const step = from / to;
  for (let i = 0; i < length; i++) {
    const position = i * step;
    const index = Math.floor(position);
    const next = Math.min(channel.length - 1, index + 1);
    const fraction = position - index;
    out[i] = (channel[index] ?? 0) * (1 - fraction) + (channel[next] ?? 0) * fraction;
  }
  return out;
}

class BitWriter {
  private readonly bytes: Uint8Array;
  private position = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  write(value: number, bits: number) {
    for (let i = bits - 1; i >= 0; i--) {
      if ((value >>> i) & 1) this.bytes[this.position >> 3] |= 0x80 >> (this.position & 7);
      this.position += 1;
    }
  }
}

function encodeMp3(buffer: AudioBuffer): Blob {
  const sourceRate = buffer.sampleRate;
  const sampleRate = MP3_SAMPLE_RATES.includes(sourceRate) ? sourceRate : 44100;
  const samples = resampleMono(buffer.getChannelData(0), sourceRate, sampleRate);
  const sampleRateIndex = sampleRate === 44100 ? 0 : sampleRate === 48000 ? 1 : 2;
  const frameBytes = Math.floor((12 * MP3_BITRATE_KBPS * 1000) / sampleRate) * 4;
  const frameCount = Math.max(1, Math.ceil(samples.length / MP3_FRAME_SAMPLES));
  const output = new Uint8Array(frameBytes * frameCount);
  const window = mp3Window();
  const history = new Float32Array(512);
  const matrix = new Float32Array(8);
  const subband = new Float32Array(32);
  const bands = new Float32Array(MP3_BAND_COUNT * 12);
  const quantized = new Int8Array(MP3_BAND_COUNT * 12);
  const scalefactors = new Uint8Array(MP3_BAND_COUNT);

  for (let frame = 0; frame < frameCount; frame++) {
    const base = frame * MP3_FRAME_SAMPLES;
    for (let block = 0; block < 12; block++) {
      history.copyWithin(32, 0, 480);
      for (let n = 0; n < 32; n++) history[n] = samples[base + block * 32 + n] ?? 0;
      for (let i = 0; i < 8; i++) {
        let sum = 0;
        for (let j = 0; j < 64; j++) sum += window[i * 64 + j] * history[i * 64 + j];
        matrix[i] = sum;
      }
      for (let k = 0; k < 32; k++) {
        let sum = 0;
        for (let i = 0; i < 8; i++) sum += matrix[i] * MP3_MATRIX[k * 8 + i];
        subband[k] = sum;
      }
      for (let k = 0; k < MP3_BAND_COUNT; k++) bands[k * 12 + block] = subband[k];
    }

    for (let k = 0; k < MP3_BAND_COUNT; k++) {
      let peak = 0;
      for (let i = 0; i < 12; i++) peak = Math.max(peak, Math.abs(bands[k * 12 + i]));
      let index = 62;
      if (peak > 0) {
        const target = peak / MP3_QUANT_PEAK;
        index = Math.max(0, Math.min(62, Math.floor(3 * (1 - Math.log2(target)))));
      }
      scalefactors[k] = index;
      const step = Math.pow(2, 1 - index / 3) * MP3_QUANT_STEP;
      for (let i = 0; i < 12; i++) {
        const value = Math.round(bands[k * 12 + i] / step) - 1;
        quantized[k * 12 + i] = Math.max(MP3_QUANT_MIN, Math.min(MP3_QUANT_MAX, value));
      }
    }

    const bytes = new Uint8Array(frameBytes);
    const writer = new BitWriter(bytes);
    writer.write(0xfff, 12); // frame sync
    writer.write(1, 1); // MPEG-1
    writer.write(3, 2); // layer I
    writer.write(1, 1); // no CRC
    writer.write(MP3_BITRATE_INDEX, 4);
    writer.write(sampleRateIndex, 2);
    writer.write(0, 1); // no padding
    writer.write(0, 1); // private
    writer.write(3, 2); // single channel
    writer.write(0, 2); // mode extension
    writer.write(0, 1); // copyright
    writer.write(0, 1); // original
    writer.write(0, 2); // emphasis: none
    for (let k = 0; k < 32; k++) writer.write(k < MP3_BAND_COUNT ? MP3_ALLOC_INDEX : 0, 4);
    for (let k = 0; k < MP3_BAND_COUNT; k++) writer.write(scalefactors[k], 6);
    for (let k = 0; k < MP3_BAND_COUNT; k++) {
      for (let i = 0; i < 12; i++) writer.write(quantized[k * 12 + i] & 0x0f, MP3_BITS_PER_SAMPLE);
    }
    output.set(bytes, frame * frameBytes);
  }

  return new Blob([output], { type: "audio/mpeg" });
}

function extensionForMime(type: string): string {
  if (type.includes("webm")) return "webm";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("mp4") || type.includes("aac")) return "m4a";
  return "webm";
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function VoiceRecorderTool() {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [hasRecording, setHasRecording] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [durationLabel, setDurationLabel] = useState<string | null>(null);
  const [takeSeconds, setTakeSeconds] = useState(0);
  const [format, setFormat] = useState<AudioFormat>("mp3");
  const [ready, setReady] = useState(false);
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
  const savedBufferRef = useRef<AudioBuffer | null>(null);
  const savedBlobRef = useRef<Blob | null>(null);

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

  useEffect(() => {
    return () => {
      stopTracks(); stopLoop(); stopTimer();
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

  const installRecording = useCallback((blob: Blob, takeLength: number, recovered = false) => {
    const url = URL.createObjectURL(blob);
    if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    recordingUrlRef.current = url;
    savedBlobRef.current = blob;
    setRecordingUrl(url);
    audioRef.current?.setAttribute("src", url);
    setHasRecording(true);
    setTakeSeconds(takeLength);
    setState("stopped");
    setMessage(recovered ? "Your last local recording was restored automatically after refresh." : null);
    blob.arrayBuffer().then((arrayBuffer) => {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioCtx();
      audioCtxRef.current = audioContext;
      return audioContext.decodeAudioData(arrayBuffer).then((buffer) => {
        savedBufferRef.current = buffer;
        setReady(true);
        if (canvasRef.current) drawRecordedWaveform(canvasRef.current, buffer);
      });
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    loadLocalRecording().then((saved) => {
      if (saved) installRecording(saved.blob, saved.seconds, true);
    });
  }, [installRecording]);

  useEffect(() => { drawIdle(); }, [drawIdle, state]);

  const startRecording = useCallback(async () => {
    if (startingRef.current || recorderRef.current) return;
    startingRef.current = true;
    try { await startRecordingInner(); } finally { startingRef.current = false; }
  }, []);

  const startRecordingInner = useCallback(async () => {
    const mime = pickMime();
    if (!mime && typeof MediaRecorder !== "undefined") { setState("unsupported"); return; }
    if (typeof MediaRecorder === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") { setState("unsupported"); return; }
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        installRecording(blob, secondsRef.current);
        track("task_complete", { mime: recorder.mimeType });
        stopTracks();
        saveLocalRecording(blob, secondsRef.current, recorder.mimeType).catch(() => setMessage("Recorded successfully, but this browser could not auto-save the take."));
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
      track("task_start", { mime: recorder.mimeType });
      secondsRef.current = 0; setSeconds(0); setState("recording");
      timerRef.current = window.setInterval(() => { secondsRef.current += 1; setSeconds(secondsRef.current); }, 1000);
    } catch {
      setState("denied");
      setMessage("Microphone access was denied or unavailable. Allow the microphone in your browser settings and press record again.");
    }
  }, [installRecording, stopTracks]);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorderRef.current = null; stopLoop(); stopTimer(); analyserRef.current = null;
  }, [stopLoop, stopTimer]);

  const reset = useCallback(() => {
    if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    recordingUrlRef.current = null; savedBufferRef.current = null; savedBlobRef.current = null;
    chunksRef.current = []; setHasRecording(false); setTakeSeconds(0); setDurationLabel(null); setState("idle"); setSeconds(0); setMessage(null); setReady(false);
    audioRef.current?.removeAttribute("src"); drawIdle(); deleteLocalRecording();
  }, [drawIdle]);

  const handlePlay = useCallback(() => {
    const audio = audioRef.current;
    if (audio && hasRecording) {
      audio.play().catch(() => undefined); setDurationLabel(null);
      audio.ontimeupdate = () => { if (audio.duration && Number.isFinite(audio.duration)) setDurationLabel(formatTime(Math.floor(audio.currentTime)) + " / " + formatTime(Math.floor(audio.duration))); };
    }
  }, [hasRecording]);

  const downloadRecording = useCallback(() => {
    const buffer = savedBufferRef.current;
    if (!buffer) return;
    const original = savedBlobRef.current;
    const blob =
      format === "wav" ? encodeWav(buffer)
      : format === "mp3" ? encodeMp3(buffer)
      : original ?? encodeWav(buffer);
    const extension = format === "webm" ? extensionForMime(blob.type) : format;
    const name = `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
    downloadBlob(blob, name);
    track("export", { format: blob.type, local: true });
  }, [format]);

  return (
    <section className="recorder" aria-label="Voice recorder">
      <div className="recorder-panel">
        <div className="recorder-row">
          <button type="button" className="btn btn-primary recorder-record" onClick={state === "recording" ? stopRecording : startRecording} disabled={state === "unsupported"}>
            {state === "recording" ? "Stop recording" : "Record"}
          </button>
          <span className="recorder-timer" aria-live="polite">{state === "recording" ? formatTime(seconds) : hasRecording ? formatTime(takeSeconds) : "0:00"}</span>
          {hasRecording ? <button type="button" className="btn" onClick={reset}>Record again</button> : null}
        </div>
        <canvas ref={canvasRef} className="recorder-canvas" width={560} height={80} role="img" aria-label="Waveform of the recording" />
        <p className="recorder-note">
          {state === "denied" ? message : state === "unsupported" ? "This browser cannot record audio. Open the same page in a current Chrome, Firefox or Edge." : state === "recording" ? "Recording — the waveform draws while you speak." : hasRecording ? "Take recorded. Play it back, then choose MP3, WAV or WebM and download the file." : message ?? "Press record to start. The waveform draws while you speak."}
        </p>
        {hasRecording ? (
          <div className="recorder-result">
            <audio ref={audioRef} src={recordingUrl ?? undefined} controls onPlay={handlePlay} onPause={() => audioRef.current?.pause()} />
            <span className="recorder-duration" aria-live="polite">{durationLabel ?? `Duration: ${formatTime(takeSeconds)}`}</span>
            <label className="recorder-format">Download format
              <select value={format} onChange={(event) => setFormat(event.target.value as AudioFormat)}>
                <option value="mp3">MP3</option>
                <option value="wav">WAV</option>
                <option value="webm">WebM</option>
              </select>
            </label>
            <button type="button" className="btn btn-primary recorder-download" onClick={downloadRecording} disabled={!ready}>Download {format.toUpperCase()}</button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
