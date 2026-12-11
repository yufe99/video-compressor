"use client";

import { useState } from "react";
import type { UiStrings } from "@/lib/ui-strings";

// The contact form. Posts to the site's own Worker (/api/contact), which
// keeps the message in the site's D1 database and writes the outcome into
// the status line. No third-party form service, no address promised.

export function ContactForm({ strings }: { strings: UiStrings }) {
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSending(true);
    setStatus(null);
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: String(data.get("message") ?? ""),
          email: String(data.get("email") ?? ""),
        }),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      setStatus(strings.contactSent);
    } catch {
      setStatus(strings.contactFailed);
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="ss-form" data-shipsite-contact onSubmit={submit}>
      <div className="ss-form-row">
        <label className="ss-field" htmlFor="contact-email">
          {strings.contactEmailLabel}
          <input
            id="contact-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder={strings.contactEmailPlaceholder}
          />
        </label>
      </div>
      <div className="ss-form-row">
        <label className="ss-field" htmlFor="contact-message">
          {strings.contactMessageLabel}
          <textarea
            id="contact-message"
            name="message"
            rows={6}
            required
            placeholder={strings.contactMessagePlaceholder}
          />
        </label>
      </div>
      <button type="submit" className="ss-btn ss-btn-primary" disabled={sending}>
        {sending ? strings.contactSending : strings.contactSubmit}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
