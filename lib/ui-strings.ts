// The site's interface words, in one place.
//
// Frozen page copy lives in content/*.json and reaches a page through the
// `content` prop. The words that belong to the interface itself — the skip
// link, the pricing page's own headings and buttons, the contact form's
// labels, the compressor's controls — are not page copy, so they live here,
// keyed by the route's language: uiStringsFor(language) answers the table for
// that language. The site ships one language today (lib/site-config.json
// carries "language": "en" and no locales), so every code answers the English
// table; a second language is one more table in TABLES.
//
// The type keeps an index signature on purpose: a control that reads a key
// this file has not been given words for yet still compiles, and
// uiStringsFor() reads that key back as its own words ("compressAnother" →
// "Compress another"), so a missing entry never renders as an empty label.

/** One language's interface words, by key. */
export type UIStrings = {
  /** The skip link every page starts with. */
  skipLink: string;
  /** The closing band's way back to the tool. */
  backToTool: string;
  /** The free plan's call to action wherever a page points at the tool. */
  pricingFreeCta: string;
  /** Any other interface word, by key. */
  [key: string]: string;
};

/** The interface words in English, the site's only language today. */
export const uiStrings: UIStrings = {
  // Every page
  skipLink: "Skip to main content",
  backToTool: "Back to the tool",
  pricingFreeCta: "Compress a video free",

  // Pricing page
  pricingComparable: "What each plan unlocks",

  // Contact page and its form
  contactEmailLabel: "Email",
  contactFormTitle: "Send a message",
  contactNameLabel: "Your name",
  contactMessageLabel: "Message",
  contactConsent: "The message is stored so the owner can answer you. Nothing about your video is sent.",
  contactSubmit: "Send message",
  contactSending: "Sending…",
  contactSent: "Thanks — your message was sent. The answer comes to the email address you gave.",
  contactFailed: "That message did not send. Please try again in a moment.",

  // The compressor's bench
  sourceLabel: "Video file",
  targetLabel: "Target file size (MB)",
  resolutionLabel: "Resolution",
  bitrateLabel: "Bitrate (kbps)",
  presetLabel: "Platform preset",
  compressCta: "Compress video",
  compressing: "Compressing…",
  downloadCta: "Download",
  compressAnotherCta: "Compress another",
  originalLabel: "Original",
  compressedLabel: "Compressed",
  savedLabel: "Saved",
  estimateLabel: "Estimated output",
  targetMinimum: "Enter a target of at least 0.1 MB.",
  targetInvalid: "Enter a target size in MB — 0.1 or more.",
  sourceRequired: "Choose a video first.",
  sourceInvalid: "That file cannot be read as a video. Try an MP4, MOV or WebM.",
  encodeFailed: "The encoder stopped before the file was finished. Try a smaller target or a shorter clip.",
  progressReading: "Reading the file",
  progressEncoding: "Encoding",
  progressFinishing: "Finishing",

  // The voice recorder's panel
  recordCta: "Record",
  stopCta: "Stop",
  playCta: "Play",
  pauseCta: "Pause",
  restartCta: "Record again",
  downloadFormatLabel: "Download as",
  micDenied: "The microphone was denied. Allow it for this site in your browser settings, then press record again.",
  micUnsupported: "This browser cannot record audio. Open the page in a current Chrome, Firefox or Edge.",
  recorderEmpty: "Press record to capture a take.",
  recorderSaving: "Saving the take…",
  recorderSaved: "The last take is saved in this browser.",
};

/** The tables the site carries, by language code. */
const TABLES: Record<string, UIStrings> = { en: uiStrings };

/** Suffixes that name the control rather than its words: dropped when a key has no entry. */
const ROLE_SUFFIXES = new Set(["cta", "button", "label", "text", "title", "aria", "placeholder", "hint", "help"]);

/** A key read back as words: "compressAnotherCta" → "Compress another". */
function humaniseKey(key: string): string {
  const words = key
    .replace(/[_.-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .toLowerCase()
    .split(" ")
    .filter(Boolean);
  if (words.length > 1 && ROLE_SUFFIXES.has(words[words.length - 1])) words.pop();
  if (!words.length) return "";
  const sentence = words.join(" ");
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

const resolved = new Map<string, UIStrings>();

/**
 * The interface words for a route's language. A code the site does not carry
 * (a region tag such as "en-GB", an empty value) answers English; a key with
 * no entry answers its own words, never blank text.
 */
export function uiStringsFor(language?: string | null): UIStrings {
  const code = String(language ?? "en").trim().toLowerCase().split(/[_.-]/)[0] || "en";
  const cached = resolved.get(code);
  if (cached) return cached;
  const table = new Proxy(TABLES[code] ?? uiStrings, {
    get(target, key, receiver) {
      if (typeof key === "symbol") return Reflect.get(target, key, receiver);
      return key in target ? target[key] : humaniseKey(key);
    },
  });
  resolved.set(code, table);
  return table;
}
