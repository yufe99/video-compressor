// Every word the site's own code writes for a visitor lives here, by key.
// Pages pass uiStringsFor(language) to client tools as props; client
// components never import lib/site-config and never write sentences inline.

export type UIStrings = {
  // chrome
  skipLink: string;
  mainNav: string;
  openMenu: string;
  closeMenu: string;
  footerNote: string;

  // tool: compress-to-target
  fileLabel: string;
  chooseFile: string;
  acceptedFormats: string;
  targetLabel: string;
  targetPh: string;
  resolutionLabel: string;
  resolutionOriginal: string;
  resolution720: string;
  resolution480: string;
  resolution360: string;
  presetLabel: string;
  presetDiscord: string;
  presetWhatsapp: string;
  presetEmail: string;
  presetWechat: string;
  presetSourceLabel: string;
  waitTitle: string;
  waitFreeLabel: string;
  waitPaidLabel: string;
  dismissLabel: string;
  estimateLabel: string;
  startNotReady: string;
  startReady: string;
  stageReading: string;
  stageEncoding: string;
  stageWriting: string;
  stepReading: string;
  stepEncoding: string;
  stepWriting: string;
  timeLeft: string;
  resultOriginal: string;
  resultCompressed: string;
  resultSaved: string;
  resultFile: string;
  download: string;
  again: string;
  shareLabel: string;
  shareCopied: string;
  previewAria: string;
  playAria: string;
  pauseAria: string;
  audioKept: string;
  audioDropped: string;
  fileRowAria: string;
  errorEncoder: string;
  errorFormat: string;
  errorMemory: string;
  errorCorrupt: string;
  exampleLabel: string;
  exampleLoading: string;
  exampleCredit: string;
  errorTargetSmall: string;
  errorTimeout: string;
  errorNoVideoTrack: string;
  retry: string;
  freeLimitsLine: string;
  freeRunsUsed: string;
  freeRunsLimit: string;
  freeLimitHit: string;
  freeLimitWorkaround: string;
  presetChanged: string;

  // platform preset table
  presetTableTitle: string;
  presetTableNote: string;
  presetDiscordNote: string;
  presetWhatsappNote: string;
  presetEmailNote: string;
  presetWechatNote: string;
  presetSuggested: string;
  presetUnverified: string;

  // contact form
  contactFormTitle: string;
  contactNameLabel: string;
  contactEmailLabel: string;
  contactMessageLabel: string;
  contactSubmit: string;
  contactSending: string;
  contactSent: string;
  contactFailed: string;
  contactConsent: string;

  // pricing
  pricingMonthly: string;
  pricingYearly: string;
  pricingSave: string;
  pricingBilledYearly: string;
  pricingFreeCta: string;
  pricingProCta: string;
  pricingComparable: string;
  pricingAnchorNote: string;
  pricingComingSoon: string;
  pricingPayMonthly: string;
  pricingPayYearly: string;
  paymentsNotConnected: string;
  marketComparisonTitle: string;
  readTheirPricing: string;

  // generic
  backToTool: string;
  minutes: string;
};

const en: UIStrings = {
  skipLink: "Skip to content",
  mainNav: "Main navigation",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  footerNote: "",

  fileLabel: "Video file",
  chooseFile: "Choose video file",
  acceptedFormats: "Accepted formats: MP4, MOV and WebM",
  targetLabel: "Target size",
  targetPh: "MB",
  resolutionLabel: "Resolution",
  resolutionOriginal: "Original",
  resolution720: "720p",
  resolution480: "480p",
  resolution360: "360p",
  presetLabel: "Platform preset",
  presetDiscord: "Discord — 20 MB",
  presetWhatsapp: "WhatsApp Status — 16 MB",
  presetEmail: "Email attachment — 25 MB",
  presetWechat: "WeChat — 25 MB",
  presetSourceLabel: "Read from",
  waitTitle: "Faster lane",
  waitFreeLabel: "Free path",
  waitPaidLabel: "Pro path",
  dismissLabel: "Not now",
  estimateLabel: "Estimated output",
  startNotReady: "Add a video and set a target size",
  startReady: "Compress to target",
  stageReading: "Reading your video",
  stageEncoding: "Encoding video",
  stageWriting: "Writing the file",
  stepReading: "Read the file",
  stepEncoding: "Encode the video",
  stepWriting: "Write the file",
  timeLeft: "about {seconds} s left",
  resultOriginal: "Original",
  resultCompressed: "Compressed",
  resultSaved: "Saved",
  resultFile: "Saved as",
  download: "Download MP4",
  again: "Compress another",
  shareLabel: "Copy Video Compressor link",
  shareCopied: "Link copied",
  previewAria: "Preview of the compressed video",
  playAria: "Play preview",
  pauseAria: "Pause preview",
  audioKept: "Audio kept from your file",
  audioDropped: "This video has no AAC audio track we can keep, so the result is video only.",
  fileRowAria: "Your video file",
  errorEncoder: "This browser cannot encode video here. Try another browser or send us a note.",
  errorFormat: "That file is not a video we can read. Use MP4, MOV or WebM.",
  errorMemory: "The browser ran out of memory. Try a shorter clip or a lower resolution.",
  errorCorrupt: "That file looks damaged and could not be read.",
  exampleLabel: "Load example clip",
  exampleLoading: "Making the example clip…",
  exampleCredit: "The example clip is generated in your browser — a 3-second 640×360 sample, nothing leaves your device.",
  errorTargetSmall: "Target must be at least 0.1 MB.",
  errorTimeout: "The job took too long. Try a shorter clip or a lower resolution.",
  errorNoVideoTrack: "No video track could be read from that file.",
  retry: "Try again",
  freeLimitsLine: "Free: 20 compressions a month, clips up to 1080p and 5 minutes, one at a time.",
  freeRunsUsed: "{used} of {limit} free compressions used this month",
  freeRunsLimit: "20 free compressions a month; one at a time, up to 1080p and 5 minutes",
  freeLimitHit: "You have used your 20 free compressions this month. The next one starts again with the next month, or trim the clip and keep going.",
  freeLimitWorkaround: "Trim the clip to under 5 minutes and it counts as a new compression.",
  presetChanged: "Preset applied",

  presetTableTitle: "Platform size limits and where each figure was read",
  presetTableNote: "Figures are suggestions read from published pages on the dates shown, not guarantees.",
  presetDiscordNote: "Discord reads 20 MB per upload.",
  presetWhatsappNote: "WhatsApp Status reads 16 MB per status.",
  presetEmailNote: "Email attachment reads 25 MB per message.",
  presetWechatNote: "WeChat reads 25 MB per file.",
  presetSuggested: "Suggested target",
  presetUnverified: "Not verified on a published page; a suggested target only.",

  contactFormTitle: "Send a note",
  contactNameLabel: "Your name",
  contactEmailLabel: "Reply email",
  contactMessageLabel: "Your message",
  contactSubmit: "Send message",
  contactSending: "Sending…",
  contactSent: "Thanks — your note is stored and we read it.",
  contactFailed: "That did not go through. Please email hello@videocompressor.cc instead.",
  contactConsent: "We store only what you write here, on this site, to reply to you.",

  pricingMonthly: "Monthly",
  pricingYearly: "Yearly",
  pricingSave: "Yearly saves two months",
  pricingBilledYearly: "billed yearly",
  pricingFreeCta: "Compress free",
  pricingProCta: "See what Pro adds",
  pricingComparable: "The plans compared",
  pricingAnchorNote: "Anchor prices read from FreeConvert, Clideo and VEED on 2026-12-08.",
  pricingComingSoon: "Coming soon",
  pricingPayMonthly: "Pay $9 / month",
  pricingPayYearly: "Pay $90 / year",
  paymentsNotConnected: "Checkout is not connected on this build yet; the prices above are what a connected checkout will charge.",
  marketComparisonTitle: "How the price compares",
  readTheirPricing: "Read their pricing",

  backToTool: "Back to the compression bench",
  minutes: "min",
};

export function uiStringsFor(language: string): UIStrings {
  void language;
  return en;
}
