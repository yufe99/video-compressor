import { ContactForm } from "../site/ContactForm";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import type { NativeRouteProps } from "./registry";

// The contact page's job: a visitor lands here to reach a person. The address
// is where the eye lands, the form sits beside it, and the sections answer
// what to write about once the form is in hand.
export default function ContactPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const email = config.contactEmail ?? "support@videocompressor.cc";
  const { h1, heroText, sections } = content;

  return (
    <>
      <a className="skip-link" href="#main">
        {s.skipLink}
      </a>
      <SiteHeader config={config} route={route} />

      <main id="main" className="page">
        <div className="wrap">
          <header className="page-head">
            <h1>{h1}</h1>
            <p className="lede">{renderCopy(heroText)}</p>
          </header>

          <section className="contact-panel" aria-labelledby="contact-panel">
            <div className="contact-panel__address">
              <p className="contact-panel__label">{s.contactEmailLabel}</p>
              <p className="contact-panel__email">
                <a href={`mailto:${email}`}>{email}</a>
              </p>
              <p className="contact-panel__hours">
                Messages sent through the form on this page reach that owner
                directly, and the answer comes back to the email address you
                write here.
              </p>
            </div>
            <ContactForm s={s} />
          </section>

          {sections.map((section) => (
            <section key={section.id} className="section">
              <div className="wrap">
                <h2>{section.title}</h2>
                {section.body ? <p>{renderCopy(section.body)}</p> : null}
                {section.items?.map((item) => (
                  <div key={item.title} className="prose-item">
                    <h3>{item.title}</h3>
                    <p>{renderCopy(item.body)}</p>
                  </div>
                ))}
                {section.steps?.map((step, i) => (
                  <div key={step.title} className="prose-item">
                    <h3>
                      {i + 1}. {step.title}
                    </h3>
                    <p>{renderCopy(step.body)}</p>
                  </div>
                ))}
              </div>
            </section>
          ))}

          <section className="closing-band">
            <div className="wrap closing-band__inner">
              <p>
                {s.backToTool} —{" "}
                <a className="btn btn--primary" href="/">
                  {s.pricingFreeCta}
                </a>
              </p>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter config={config} />
    </>
  );
}
