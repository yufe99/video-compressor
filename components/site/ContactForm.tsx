"use client";

import { useState } from "react";
import type { UIStrings } from "../../lib/ui-strings";

// The contact page's form: posts to the site's own Worker, which stores the
// message in D1 and answers in the status line. No analytics, no third party.
export function ContactForm({ s }: { s: UIStrings }) {
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSending(true);
    setStatus("");
    const data = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/_site/contact", { method: "POST", body: data });
      if (!res.ok) throw new Error(String(res.status));
      setStatus(s.contactSent);
      e.currentTarget.reset();
    } catch {
      setStatus(s.contactFailed);
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="contact-form" data-shipsite-contact onSubmit={onSubmit}>
      <h2 className="contact-form__title">{s.contactFormTitle}</h2>
      <div className="contact-form__fields">
        <label className="field">
          {s.contactNameLabel}
          <input name="name" type="text" autoComplete="name" />
        </label>
        <label className="field">
          {s.contactEmailLabel}
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <label className="field">
          {s.contactMessageLabel}
          <textarea
            name="message"
            required
            rows={5}
            placeholder={s.contactMessageLabel}
          />
        </label>
      </div>
      <p className="contact-form__consent">{s.contactConsent}</p>
      <button
        type="submit"
        className="btn btn--primary contact-form__submit"
        disabled={sending}
      >
        {sending ? s.contactSending : s.contactSubmit}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
