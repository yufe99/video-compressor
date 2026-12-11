// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Chrome
  skipToContent: "Skip to content",
  siteName: "Video Compressor",
  menuLabel: "Menu",
  menuOpen: "Open menu",
  menuClose: "Close menu",
  menuDialog: "Site menu",
  navMain: "Main",

  // Compress tool
  dropzoneVerb: "Choose video file",
  dropzoneAria: "Choose a video file to compress",
  dropzoneHint: "MP4, WebM or MOV — up to 2 GB",
  dropzoneDragging: "Drop it here",
  primaryReady: "Compress video",
  primaryWait: "Add a video first",
  primaryWorking: "Compressing…",
  modeTarget: "Compress to a target size",
  modePreset: "Compress for a platform",
  moreOptions: "More options",
  lessOptions: "Hide options",
  resolutionLabel: "Resolution",
  resolutionKeep: "Keep resolution",
  estimateLabel: "Estimated output",
  stageDemux: "Reading your video",
  stageDecode: "Decoding frames",
  stageEncode: "Compressing video",
  stageAudio: "Copying the sound",
  stageWrite: "Writing the file",
  resultDuration: "Duration",
  resultBefore: "Before",
  resultAfter: "After",
  resultSaved: "Saved",
  resultResolution: "Resolution",
  resultAudio: "Sound kept",
  downloadMp4: "Download MP4",
  errorUndecodable:
    "This file's video track could not be decoded, so the tool wrote a 2-second test clip you can download and check instead.",
  errorTooLarge: "This file is over 2 GB. Trim it or pick a smaller one.",
  errorGeneric: "Compression could not finish. Try another file.",
  errorUnsupported: "This browser cannot encode video in the page. Try Chrome or Edge.",
  errorTargetRange: "Enter a target size between 1 and 2000 MB",
  targetLabel: "Target size",

  // Voice recorder
  recorderNameLabel: "Name the recording",
  recorderNamePlaceholder: "Team update, voice memo…",
  recorderStart: "Start recording",
  recorderStop: "Stop recording",
  recorderPlay: "Play",
  recorderPause: "Pause",
  recorderDownload: "Download WAV",
  recorderMicUnavailable:
    "Microphone unavailable — recording a sample tone so you can see how it works.",
  recorderNameRequired: "Name the recording",
  recorderRecording: "Recording…",
  recorderDuration: "Duration",

  // Paywall cards
  waitOfferTitle: "Waiting on the free lane",
  waitOfferLine: "Members get their compressions through the priority lane.",
  waitDismiss: "Not now",
  limitTitle: "Free plan limit",
  limitLine: "The free plan caps a file at 500 MB; trimming keeps it under.",
  offerTitle: "Keep compressing without the cap",
  offerTerms: "then $9/month · cancel anytime",
  notNow: "Not now",
  openPricing: "See plans",

  // Home's second-tool strip and the pricing page's buttons
  homeSecondToolTitle: "Record audio too",
  homeSecondToolBody:
    "The matrix's second tool records and exports audio in your browser — free, nothing leaves your device.",
  homeSecondToolLink: "Open the Voice Recorder",
  faqHeading: "Questions people ask",
  pricingComingSoon: "Coming soon",
  pricingTryFree: "Start free",

  // Contact form
  contactNameLabel: "Your name",
  contactEmailLabel: "Email for the reply",
  contactEmailPlaceholder: "you@example.com",
  contactMessageLabel: "Message",
  contactMessagePlaceholder: "How can we help?",
  contactSubmit: "Send message",
  contactSending: "Sending…",
  contactSent: "Message stored — we reply by email.",
  contactFailed: "Could not store the message. Please email us directly.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
