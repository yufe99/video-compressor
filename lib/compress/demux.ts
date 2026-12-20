// Demuxers: read a source file into tracks of samples.
// MP4/MOV (ISO-BMFF) and WebM (EBML/Matroska). Output is one unified shape:
// every sample carries its data, decode timestamp in microseconds, and keyframe
// flag, so the engine can treat both containers the same way.

import { findBox, findChild, readI16, readU16, readU32, readU64, walkBoxes } from "./boxes";
import type { Box } from "./boxes";

export type Sample = {
  data: Uint8Array;
  dtsUs: number;
  key: boolean;
};

export type Track = {
  kind: "video" | "audio";
  timescale: number;
  durationUs: number;
  codec: string;
  description: Uint8Array | null;
  samples: Sample[];
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
  channels: number;
};

export type Demuxed = {
  // "mov" marks a QuickTime file (a `qt` brand, or an ISO-BMFF layout with no
  // `ftyp` box at all); the sample tables are read the same way either way.
  container: "mp4" | "mov" | "webm";
  video: Track | null;
  audio: Track | null;
  durationUs: number;
};

export class DemuxError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function emptyTrack(kind: "video" | "audio"): Track {
  return {
    kind,
    timescale: 1_000_000,
    durationUs: 0,
    codec: "",
    description: null,
    samples: [],
    width: 0,
    height: 0,
    fps: 30,
    sampleRate: 48000,
    channels: 2,
  };
}

// ---------------------------------------------------------------------------
// MP4 / MOV
// ---------------------------------------------------------------------------

function avcCodecString(avcC: Uint8Array): string {
  // avcC layout: [configVer][profile][compat][level][...]
  const profile = avcC[1];
  const constraints = avcC[2];
  const level = avcC[3];
  const hex = (v: number) => v.toString(16).toUpperCase().padStart(2, "0");
  return `avc1.${hex(profile)}${hex(constraints)}${hex(level)}`;
}

// Video sample entries this demuxer expects a decoder configuration from.
const MUST_CONFIGURE_VIDEO = new Set(["avc1", "hvc1", "encv"]);
// HEVC sample entries, whose configuration lives in `hvcC`.
const HEVC_VIDEO = new Set(["hvc1", "hev1", "dvh1", "dvhe"]);
// QuickTime entries this demuxer cannot configure but a browser may still
// decode (HEVC in `hev1`, ProRes, Motion JPEG, AV1). Their sample tables are
// parsed anyway and the browser's own decoder decides whether they can play.
const BROWSER_DECIDES_VIDEO = new Set([
  "hev1",
  "dvh1",
  "dvhe",
  "apch",
  "apcn",
  "apcs",
  "apco",
  "ap4h",
  "ap4x",
  "jpeg",
  "mjpa",
  "mjpb",
  "mjpg",
  "av01",
]);

function demuxMp4Track(buf: Uint8Array, trak: Box, kind: "video" | "audio"): Track {
  const track = emptyTrack(kind);
  const mdia = findChild(buf, trak, "mdia");
  if (!mdia) throw new DemuxError("file-corrupt", "This video file has no media track.");
  const mdhd = findChild(buf, mdia, "mdhd");
  const hdlr = findChild(buf, mdia, "hdlr");
  const minf = findChild(buf, mdia, "minf");
  const stbl = minf ? findChild(buf, minf, "stbl") : null;
  if (!mdhd || !hdlr || !stbl) throw new DemuxError("file-corrupt", "This video file is missing a track table.");

  const mdhdPayload = mdhd.start;
  // mdhd version 1 keeps 64-bit creation/modification times before the
  // timescale; QuickTime writers use it for long recordings.
  const mdhdV1 = buf[mdhdPayload] >= 1;
  const timescale = readU32(buf, mdhdPayload + (mdhdV1 ? 20 : 12));
  const duration = mdhdV1 ? readU64(buf, mdhdPayload + 24) : readU32(buf, mdhdPayload + 16);
  track.timescale = timescale || 1_000_000;
  track.durationUs = Math.round((duration * 1_000_000) / track.timescale);

  const handler = String.fromCharCode(buf[hdlr.start + 8], buf[hdlr.start + 9], buf[hdlr.start + 10], buf[hdlr.start + 11]);
  if (kind === "video" && handler !== "vide") throw new DemuxError("file-corrupt", "This file has no video track.");
  if (kind === "audio" && handler !== "soun") return track; // no audio track, that is fine

  // tkhd width/height (16.16 fixed, at the end of the payload)
  const tkhd = findChild(buf, trak, "tkhd");
  let width = 0;
  let height = 0;
  if (tkhd && tkhd.end - tkhd.start >= 84) {
    width = readU32(buf, tkhd.end - 8) / 65536;
    height = readU32(buf, tkhd.end - 4) / 65536;
  }
  track.width = Math.round(width) || 1920;
  track.height = Math.round(height) || 1080;

  // stsd: first sample entry
  const stsd = findChild(buf, stbl, "stsd");
  if (!stsd) throw new DemuxError("file-corrupt", "This video file has no sample description.");
  const entry = walkBoxes(buf, stsd.start + 8, stsd.end).next();
  const entryBox = entry.done ? null : entry.value;
  if (!entryBox) throw new DemuxError("file-corrupt", "This video file has an empty sample description.");
  const entryType = entryBox.type;

  if (kind === "video") {
    if (!MUST_CONFIGURE_VIDEO.has(entryType) && !HEVC_VIDEO.has(entryType) && !BROWSER_DECIDES_VIDEO.has(entryType)) {
      throw new DemuxError(
        "format-unsupported",
        `This video track uses ${entryType}, which this browser cannot decode.`,
      );
    }
    // VisualSampleEntry has a fixed 78-byte header before child boxes
    // (avcC/hvcC); walking from the payload start misreads width/height
    // as a box size and never finds the decoder configuration.
    const hevc = HEVC_VIDEO.has(entryType);
    const config = findBox(buf, entryBox.start + 78, entryBox.end, hevc ? "hvcC" : "avcC");
    if (config) {
      track.description = buf.slice(config.boxStart, config.end);
      track.codec = hevc ? "hvc1.1.6.L93.B0" : avcCodecString(buf.slice(config.start, config.end));
    } else if (MUST_CONFIGURE_VIDEO.has(entryType)) {
      throw new DemuxError("file-corrupt", "This video track has no decoder configuration.");
    } else {
      // A QuickTime entry this demuxer cannot configure: keep the track and
      // let the browser's decoder decide whether it can play.
      track.codec = entryType;
    }
    if (entryBox.end - entryBox.start >= 32) {
      const w = readU16(buf, entryBox.start + 24);
      const h = readU16(buf, entryBox.start + 26);
      if (w && h) {
        track.width = w;
        track.height = h;
      }
    }
  } else {
    if (entryType !== "mp4a" && entryType !== "enca") {
      return track; // unsupported audio track: video-only output is still honest
    }
    // AudioSampleEntry has a fixed 28-byte header before its child boxes;
    // QuickTime writers also use version 1 (44 bytes) and often nest `esds`
    // inside a `wave` atom instead of putting it directly in the entry.
    const entryVersion = readU16(buf, entryBox.start + 8);
    const childStart = entryVersion === 1 ? entryBox.start + 44 : entryBox.start + 28;
    let esds = findBox(buf, childStart, entryBox.end, "esds");
    if (!esds) {
      const wave = findBox(buf, childStart, entryBox.end, "wave");
      if (wave) esds = findBox(buf, wave.start, wave.end, "esds");
    }
    if (!esds) return track;
    track.description = buf.slice(esds.boxStart, esds.end);
    track.codec = "mp4a.40.2";
    if (entryBox.end - entryBox.start >= 28) {
      track.channels = readU16(buf, entryBox.start + 16) || 2;
      track.sampleRate = readU32(buf, entryBox.start + 24) >>> 16 || 48000;
    }
  }

  // stts: sample decode times
  const stts = findChild(buf, stbl, "stts");
  if (!stts) throw new DemuxError("file-corrupt", "This video file has no sample timing table.");
  const sttsEntries = readU32(buf, stts.start + 4);
  const dts: number[] = [];
  let t = 0;
  let p = stts.start + 8;
  for (let i = 0; i < sttsEntries; i++) {
    const count = readU32(buf, p);
    const delta = readU32(buf, p + 4);
    for (let c = 0; c < count; c++) {
      dts.push(t);
      t += delta;
    }
    p += 8;
  }
  let sampleCount = dts.length;

  // stsz: sample sizes
  const stsz = findChild(buf, stbl, "stsz");
  const stz = findChild(buf, stbl, "stz ");
  const sizeBox = stsz || stz;
  if (!sizeBox) throw new DemuxError("file-corrupt", "This video file has no sample sizes.");
  const baseSize = readU32(buf, sizeBox.start + 4);
  const declaredSizes = readU32(buf, sizeBox.start + 8);
  if (baseSize === 0 && declaredSizes > 0 && declaredSizes < sampleCount) {
    // Some QuickTime writers disagree between stts and stsz; the smaller
    // table is the one whose entries actually exist.
    sampleCount = declaredSizes;
  }
  const sizes: number[] = new Array(sampleCount);
  if (baseSize > 0) {
    for (let i = 0; i < sampleCount; i++) sizes[i] = baseSize;
  } else {
    p = sizeBox.start + 12; // version/flags, sample_size, sample_count, then entries
    for (let i = 0; i < sampleCount; i++) sizes[i] = readU32(buf, p + i * 4);
  }

  // stss: sync samples (1-based)
  const stss = findChild(buf, stbl, "stss");
  const key: boolean[] = new Array(sampleCount).fill(!stss);
  if (stss) {
    const n = readU32(buf, stss.start + 4);
    p = stss.start + 8;
    for (let i = 0; i < n; i++) {
      const s = readU32(buf, p + i * 4) - 1;
      if (s >= 0 && s < sampleCount) key[s] = true;
    }
  }

  // stsc + stco: chunk layout
  const stsc = findChild(buf, stbl, "stsc");
  const stco = findChild(buf, stbl, "stco");
  const co64 = findChild(buf, stbl, "co64");
  const offsetBox = stco || co64;
  if (!stsc || !offsetBox) throw new DemuxError("file-corrupt", "This video file has no chunk table.");
  const numChunks = readU32(buf, offsetBox.start + 4);
  const chunkOffsets: number[] = new Array(numChunks);
  p = offsetBox.start + 8;
  for (let i = 0; i < numChunks; i++) {
    chunkOffsets[i] = co64 ? readU32(buf, p + i * 8) * 0x100000000 + readU32(buf, p + i * 8 + 4) : readU32(buf, p + i * 4);
  }
  const entries = readU32(buf, stsc.start + 4);
  const perChunk: number[] = new Array(numChunks).fill(0);
  let prevFirst = 0; // 0-based chunk index the previous entry starts at
  let prevPer = 0;
  p = stsc.start + 8;
  for (let e = 0; e < entries; e++) {
    const first = Math.max(0, readU32(buf, p) - 1); // first_chunk is 1-based
    const per = readU32(buf, p + 4);
    for (let c = prevFirst; c < Math.min(first, numChunks); c++) perChunk[c] = prevPer;
    prevFirst = first;
    prevPer = per;
    p += 12;
  }
  for (let c = prevFirst; c < numChunks; c++) perChunk[c] = prevPer;

  // slice samples out of the file
  const samples: Sample[] = new Array(sampleCount);
  let sampleIdx = 0;
  let inChunk = 0;
  for (let c = 0; c < numChunks && sampleIdx < sampleCount; c++) {
    let off = chunkOffsets[c];
    const per = perChunk[c] || 1;
    for (let s = 0; s < per && sampleIdx < sampleCount; s++) {
      const size = sizes[sampleIdx];
      if (off + size > buf.length || size === 0) {
        sampleIdx++;
        continue;
      }
      samples[sampleIdx] = {
        // subarray, not slice: a camera MOV can be hundreds of MB, and
        // copying every sample would hold the file twice in memory.
        data: buf.subarray(off, off + size),
        dtsUs: Math.round((dts[sampleIdx] * 1_000_000) / track.timescale),
        key: key[sampleIdx],
      };
      off += size;
      sampleIdx++;
      inChunk++;
    }
  }
  track.samples = samples.filter(Boolean) as Sample[];

  // fps from average delta
  if (track.samples.length > 1) {
    const first = track.samples[0].dtsUs;
    const last = track.samples[track.samples.length - 1].dtsUs;
    const spanUs = last - first;
    if (spanUs > 0) track.fps = (track.samples.length - 1) * 1_000_000 / spanUs;
  }
  return track;
}

// Top-level box types that identify an ISO-BMFF / QuickTime file even when it
// does not open with `ftyp` (older QuickTime writers start at `moov`, `wide`
// or `mdat`).
const ISO_TOP_LEVEL = new Set([
  "ftyp",
  "styp",
  "moov",
  "mdat",
  "free",
  "skip",
  "wide",
  "pnot",
  "moof",
  "sidx",
  "meta",
]);

function isIsoBmff(buf: Uint8Array): boolean {
  if (buf.length < 8) return false;
  return ISO_TOP_LEVEL.has(String.fromCharCode(buf[4], buf[5], buf[6], buf[7]));
}

function quickTimeBrand(buf: Uint8Array, ftyp: Box | null): boolean {
  if (!ftyp || ftyp.end - ftyp.start < 4) return false;
  const brand = String.fromCharCode(buf[ftyp.start], buf[ftyp.start + 1], buf[ftyp.start + 2], buf[ftyp.start + 3])
    .trim()
    .toLowerCase();
  return brand.startsWith("qt") || brand === "quicktime";
}

export function demuxMp4(buf: Uint8Array): Demuxed {
  if (!isIsoBmff(buf)) {
    throw new DemuxError("format-unsupported", "This file is not an MP4 or MOV video.");
  }
  const ftyp = findBox(buf, 0, buf.length, "ftyp");
  const container: Demuxed["container"] = !ftyp || quickTimeBrand(buf, ftyp) ? "mov" : "mp4";
  const moov = findBox(buf, 0, buf.length, "moov");
  if (!moov) throw new DemuxError("file-corrupt", "This video file is missing its movie table.");
  const mvhd = findChild(buf, moov, "mvhd");
  let movieTimescale = 1000;
  let movieDurationUs = 0;
  if (mvhd) {
    // mvhd version 1 stores 64-bit creation/modification times and duration.
    const mvhdV1 = buf[mvhd.start] >= 1;
    movieTimescale = readU32(buf, mvhd.start + (mvhdV1 ? 20 : 12)) || 1000;
    const raw = mvhdV1 ? readU64(buf, mvhd.start + 24) : readU32(buf, mvhd.start + 16);
    movieDurationUs = Math.round((raw * 1_000_000) / movieTimescale);
  }
  let video: Track | null = null;
  let audio: Track | null = null;
  let videoError: DemuxError | null = null;
  for (const trak of walkBoxes(buf, moov.start, moov.end)) {
    if (trak.type !== "trak") continue;
    const hdlrBox = findChild(buf, trak, "mdia");
    const hdlr = hdlrBox ? findChild(buf, hdlrBox, "hdlr") : null;
    const handler = hdlr
      ? String.fromCharCode(buf[hdlr.start + 8], buf[hdlr.start + 9], buf[hdlr.start + 10], buf[hdlr.start + 11])
      : "";
    if (handler === "vide") {
      // A camera MOV can carry more than one video track (a proxy or preview
      // alongside the real one): keep the first that has samples, and never
      // let one unreadable track sink the whole file.
      try {
        const t = demuxMp4Track(buf, trak, "video");
        if (!video || (!video.samples.length && t.samples.length)) video = t;
      } catch (err) {
        if (err instanceof DemuxError && !videoError) videoError = err;
      }
    } else if (handler === "soun") {
      // An audio table we cannot read only costs the audio track, which the
      // result reports honestly as dropped.
      try {
        const t = demuxMp4Track(buf, trak, "audio");
        if (!audio || (!audio.samples.length && t.samples.length)) audio = t;
      } catch {
        // keep whatever audio track already parsed
      }
    }
  }
  if (!video) {
    if (videoError) throw videoError;
    throw new DemuxError("file-corrupt", "This video file has no video track.");
  }
  if (!audio) {
    const t = emptyTrack("audio");
    t.codec = "";
    t.description = null;
    audio = t;
  }
  const durationUs = movieDurationUs || video.durationUs;
  return { container, video, audio, durationUs };
}

// ---------------------------------------------------------------------------
// WebM (EBML)
// ---------------------------------------------------------------------------

const EBML_SEGMENT = 0x18538067;
const EBML_CLUSTER = 0x1f43b675;
const EBML_INFO = 0x1549a966;
const EBML_TRACKS = 0x1654ae6b;
const EBML_TRACKENTRY = 0xae;
const EBML_TRACKTYPE = 0x83;
const EBML_CODECID = 0x86;
const EBML_CODECPRIVATE = 0x63a2;
const EBML_VIDEO = 0xe0;
const EBML_PIXELWIDTH = 0xb0;
const EBML_PIXELHEIGHT = 0xba;
const EBML_AUDIO = 0xe1;
const EBML_SAMPLINGFREQ = 0xb5;
const EBML_CHANNELS = 0x9f;
const EBML_TIMECODE = 0xe7;
const EBML_SIMPLEBLOCK = 0xa3;
const EBML_BLOCKGROUP = 0xa0;
const EBML_BLOCK = 0xa1;
const EBML_TIMECODESCALE = 0x2ad9b1;
const EBML_DURATION = 0x4489;

type EbmlNode = { id: number; data: Uint8Array };

function readVintId(buf: Uint8Array, p: number): { id: number; len: number } {
  const first = buf[p];
  if (first === 0) return { id: 0, len: 0 };
  let len = 1;
  let mask = 0x80;
  while (len < 8 && !(first & mask)) {
    mask >>= 1;
    len++;
  }
  // Element IDs keep their marker bits (0x1A45DFA3, 0x18538067, ...);
  // stripping them makes every ID miss the constants below.
  let id = first;
  for (let i = 1; i < len; i++) id = (id << 8) | buf[p + i];
  return { id: id >>> 0, len };
}

function readVintSize(buf: Uint8Array, p: number): { value: number; len: number } {
  const first = buf[p];
  if (first === 0) return { value: 0, len: 0 };
  let len = 1;
  let mask = 0x80;
  while (len < 8 && !(first & mask)) {
    mask >>= 1;
    len++;
  }
  let value = first & (mask - 1);
  for (let i = 1; i < len; i++) value = (value << 8) | buf[p + i];
  return { value, len };
}

function* ebmlChildren(buf: Uint8Array, from: number, to: number): Generator<EbmlNode> {
  let p = from;
  while (p < to) {
    const id = readVintId(buf, p);
    if (id.len === 0) break;
    const size = readVintSize(buf, p + id.len);
    if (size.len === 0) break;
    const dataStart = p + id.len + size.len;
    // An all-ones size is EBML "unknown size" (common for Segment/Cluster):
    // the element runs to the end of its parent.
    const unknown = size.value === 2 ** (7 * size.len) - 1;
    const dataLen = unknown ? to - dataStart : size.value;
    if (dataLen < 0 || dataStart + dataLen > to) break;
    yield { id: id.id, data: buf.slice(dataStart, dataStart + dataLen) };
    p = dataStart + dataLen;
  }
}

function ebmlUint(node: EbmlNode): number {
  let v = 0;
  for (let i = 0; i < node.data.length; i++) v = v * 256 + node.data[i];
  return v;
}

function ebmlFloat(node: EbmlNode): number {
  if (node.data.length === 4) {
    return new DataView(node.data.buffer, node.data.byteOffset, 4).getFloat32(0, false);
  }
  if (node.data.length === 8) {
    return new DataView(node.data.buffer, node.data.byteOffset, 8).getFloat64(0, false);
  }
  return 0;
}

function ebmlString(node: EbmlNode): string {
  try {
    return new TextDecoder().decode(node.data);
  } catch {
    return "";
  }
}

type WebMTrack = {
  trackNumber: number;
  kind: "video" | "audio";
  codec: string;
  description: Uint8Array | null;
  width: number;
  height: number;
  sampleRate: number;
  channels: number;
};

function webmCodec(track: WebMTrack): string {
  if (track.kind === "audio") {
    if (track.codec === "A_OPUS") return "opus";
    if (track.codec === "A_VORBIS") return "vorbis";
    return "";
  }
  if (track.codec === "V_VP8") return "vp8";
  if (track.codec === "V_VP9") return "vp09.00.10.08";
  if (track.codec === "V_AV1" || track.codec === "V_AV01") return "av01.0.05.08";
  return "";
}

function demuxWebm(buf: Uint8Array): Demuxed {
  if (buf.length < 5 || buf[0] !== 0x1a || buf[1] !== 0x45 || buf[2] !== 0xdf || buf[3] !== 0xa3) {
    throw new DemuxError("format-unsupported", "This file is not a WebM video.");
  }
  let timecodeScale = 1000000;
  let durationRaw = 0;
  const webmTracks = new Map<number, WebMTrack>();
  const samplesByTrack = new Map<number, Sample[]>();
  let durationFromClusters = 0;

  for (const top of ebmlChildren(buf, 0, buf.length)) {
    if (top.id === EBML_SEGMENT) {
      for (const seg of ebmlChildren(top.data, 0, top.data.length)) {
        if (seg.id === EBML_INFO) {
          for (const c of ebmlChildren(seg.data, 0, seg.data.length)) {
            if (c.id === EBML_TIMECODESCALE) timecodeScale = ebmlUint(c) || 1000000;
            if (c.id === EBML_DURATION) durationRaw = ebmlFloat(c);
          }
        } else if (seg.id === EBML_TRACKS) {
          for (const entry of ebmlChildren(seg.data, 0, seg.data.length)) {
            if (entry.id !== EBML_TRACKENTRY) continue;
            let kind: "video" | "audio" | null = null;
            let codec = "";
            let description: Uint8Array | null = null;
            let width = 0;
            let height = 0;
            let sampleRate = 48000;
            let channels = 2;
            for (const c of ebmlChildren(entry.data, 0, entry.data.length)) {
              if (c.id === EBML_TRACKTYPE) {
                const t = ebmlUint(c);
                kind = t === 1 ? "video" : t === 2 ? "audio" : null;
              } else if (c.id === EBML_CODECID) codec = ebmlString(c);
              else if (c.id === EBML_CODECPRIVATE) description = c.data;
              else if (c.id === EBML_VIDEO) {
                for (const v of ebmlChildren(c.data, 0, c.data.length)) {
                  if (v.id === EBML_PIXELWIDTH) width = ebmlUint(v);
                  if (v.id === EBML_PIXELHEIGHT) height = ebmlUint(v);
                }
              } else if (c.id === EBML_AUDIO) {
                for (const v of ebmlChildren(c.data, 0, c.data.length)) {
                  if (v.id === EBML_SAMPLINGFREQ) sampleRate = Math.round(ebmlFloat(v)) || 48000;
                  if (v.id === EBML_CHANNELS) channels = ebmlUint(v) || 2;
                }
              }
            }
            if (!kind) continue;
            // Track number lives in the TrackNumber child (0xD7); blocks carry
            // the same number as their first EBML vint, decoded below.
            let trackNumber = 0;
            for (const c of ebmlChildren(entry.data, 0, entry.data.length)) {
              if (c.id === 0xd7) trackNumber = ebmlUint(c);
            }
            const tr = {
              kind,
              codec,
              description,
              width: width || 1920,
              height: height || 1080,
              sampleRate,
              channels,
              trackNumber,
            };
            webmTracks.set(trackNumber, tr);
            samplesByTrack.set(trackNumber, []);
          }
        } else if (seg.id === EBML_CLUSTER) {
          let clusterTc = 0;
          for (const c of ebmlChildren(seg.data, 0, seg.data.length)) {
            if (c.id === EBML_TIMECODE) clusterTc = ebmlUint(c);
            else if (c.id === EBML_SIMPLEBLOCK || c.id === EBML_BLOCKGROUP) {
              const blockList: EbmlNode[] = [];
              if (c.id === EBML_SIMPLEBLOCK) blockList.push(c);
              else for (const b of ebmlChildren(c.data, 0, c.data.length)) if (b.id === EBML_BLOCK) blockList.push(b);
              for (const b of blockList) {
                if (b.data.length < 4) continue;
                const trackVint = readVintSize(b.data, 0);
                if (trackVint.len === 0 || b.data.length < trackVint.len + 3) continue;
                const track = trackVint.value;
                const tcDelta = readI16(b.data, trackVint.len);
                const flags = b.data[trackVint.len + 2];
                let payload = b.data.subarray(trackVint.len + 3);
                // lacing
                const lacing = (flags & 0x06) >> 1;
                let frames: Uint8Array[] = [];
                if (lacing !== 0 && payload.length > 0) {
                  const numFrames = payload[0] + 1;
                  payload = payload.subarray(1);
                  if (lacing === 2) {
                    const size = Math.floor(payload.length / numFrames);
                    for (let f = 0; f < numFrames; f++) frames.push(payload.subarray(f * size, Math.min((f + 1) * size, payload.length)));
                  } else {
                    // Xiph lacing
                    let sizes: number[] = [];
                    let p = 0;
                    while (p < payload.length) {
                      let size = 0;
                      let byte = payload[p++];
                      while (byte === 255) {
                        size += 255;
                        byte = payload[p++];
                      }
                      size += byte;
                      sizes.push(size);
                      if (sizes.length === numFrames - 1) break;
                    }
                    sizes.push(payload.length - sizes.reduce((a, b) => a + b, 0));
                    let o = 0;
                    for (const s of sizes) {
                      frames.push(payload.subarray(o, o + s));
                      o += s;
                    }
                  }
                } else {
                  frames = [payload];
                }
                const key = (flags & 0x80) !== 0;
                const dtsUs = Math.round(((clusterTc + tcDelta) * timecodeScale) / 1000);
                const list = samplesByTrack.get(track) || [];
                for (const f of frames) {
                  list.push({ data: f, dtsUs, key: key && list.length === 0 });
                }
                samplesByTrack.set(track, list);
                if (dtsUs + 1000 > durationFromClusters) durationFromClusters = dtsUs;
              }
            }
          }
        }
      }
    }
  }

  if (webmTracks.size === 0) throw new DemuxError("file-corrupt", "This WebM file has no tracks.");
  let video: Track | null = null;
  let audio: Track | null = null;
  for (const tr of webmTracks.values()) {
    const samples = samplesByTrack.get(tr.trackNumber) || [];
    const fc = webmCodec(tr);
    if (!fc) continue;
    const t: Track = {
      kind: tr.kind,
      timescale: 1_000_000,
      durationUs: samples.length ? samples[samples.length - 1].dtsUs : 0,
      codec: fc,
      description: tr.description,
      samples,
      width: tr.width,
      height: tr.height,
      fps: 30,
      sampleRate: tr.sampleRate,
      channels: tr.channels,
    };
    if (tr.kind === "video") {
      video = t;
      if (t.samples.length > 1) {
        const first = t.samples[0].dtsUs;
        const last = t.samples[t.samples.length - 1].dtsUs;
        if (last > first) t.fps = (t.samples.length - 1) * 1_000_000 / (last - first);
      }
    } else {
      audio = t;
    }
  }
  if (!video) throw new DemuxError("file-corrupt", "This WebM file has no video track.");
  if (!audio) {
    const t = emptyTrack("audio");
    audio = t;
  }
  const duration = Math.round((durationRaw * timecodeScale) / 1000) || durationFromClusters || video.durationUs;
  return { container: "webm", video, audio, durationUs: duration };
}

export function demux(bytes: Uint8Array): Demuxed {
  if (isIsoBmff(bytes)) {
    return demuxMp4(bytes);
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return demuxWebm(bytes);
  }
  throw new DemuxError("format-unsupported", "This file is not a video we can read (MP4, MOV or WebM).");
}
