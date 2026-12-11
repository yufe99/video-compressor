"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import type { UiStrings } from "@/lib/ui-strings";

// The site's own header and footer. The platform puts no chrome on a page:
// this component renders the skip link, the brand row, the grouped nav, the
// guides dropdown, the phone menu drawer and the footer groups.
//
// A client component never imports lib/site-config at runtime, so the pages
// (server components) hand over the config as props; only type-only imports
// cross the boundary here.
//
// aria-current is resolved from currentPath when a page passes it, else from
// the `path` prop, else from the router's own pathname, so no page has to
// hand the header a path for the active link to work.

export type ChromeProps = {
  config: SiteConfig;
  path?: string;
  currentPath?: string;
  strings: UiStrings;
};

function isActive(path: string, href: string) {
  return path === href || (href !== "/" && path.startsWith(href));
}

function BrandMark({ config }: Pick<ChromeProps, "config">) {
  return (
    <a className="ss-logo" href="/" aria-label={config.brandName ?? "Video Compressor"}>
      {config.brandLogo ? (
        <img src={config.brandLogo} alt="" width={26} height={26} />
      ) : (
        <span className="ss-logo-mark" aria-hidden="true" />
      )}
      <span className="ss-logo-word">{config.brandName}</span>
    </a>
  );
}

function SiteNav({ config, path, strings }: Pick<ChromeProps, "config" | "strings"> & { path: string }) {
  const [guidesOpen, setGuidesOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const nav = config.nav ?? [];
  const groups = config.navGroups ?? [];
  const guides = groups.find((group) => group.label === "Guides");

  useEffect(() => {
    if (!guidesOpen && !menuOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setGuidesOpen(false);
        setMenuOpen(false);
      }
    };
    const onDocumentClick = (event: MouseEvent) => {
      if (!menuOpen) return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".ss-menu-drawer, .ss-menu-btn")) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", close);
    document.addEventListener("click", onDocumentClick);
    return () => {
      window.removeEventListener("keydown", close);
      document.removeEventListener("click", onDocumentClick);
    };
  }, [guidesOpen, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const first = document.querySelector<HTMLElement>(".ss-menu-drawer a");
    first?.focus();
  }, [menuOpen]);

  return (
    <>
      <nav className="ss-nav" aria-label={strings.navMain}>
        {nav.map((item) => (
          <a
            key={item.href}
            className={`ss-nav-link${isActive(path, item.href) ? " ss-nav-link-active" : ""}`}
            href={item.href}
            aria-current={isActive(path, item.href) ? "page" : undefined}
          >
            {item.label}
          </a>
        ))}
        {guides && (
          <div className="ss-guides">
            <button
              type="button"
              className="ss-guides-toggle"
              aria-expanded={guidesOpen}
              aria-controls="ss-guides-menu"
              onClick={() => setGuidesOpen((open) => !open)}
            >
              {guides.label}
              <span className="ss-guides-caret" aria-hidden="true" />
            </button>
            {guidesOpen && (
              <div className="ss-guides-menu" id="ss-guides-menu">
                {guides.items.map((item) => (
                  <a
                    key={item.href}
                    className={`ss-guides-item${isActive(path, item.href) ? " ss-nav-link-active" : ""}`}
                    href={item.href}
                    aria-current={isActive(path, item.href) ? "page" : undefined}
                    onClick={() => setGuidesOpen(false)}
                  >
                    {item.label}
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </nav>
      <button
        type="button"
        className="ss-menu-btn"
        aria-label={strings.menuLabel}
        aria-expanded={menuOpen}
        aria-controls="ss-menu-drawer"
        onClick={() => setMenuOpen((open) => !open)}
      >
        {strings.menuLabel}
      </button>
      {menuOpen && (
        <div className="ss-menu-drawer" role="dialog" aria-modal="true" aria-label={strings.menuDialog}>
          <nav className="ss-menu-nav" aria-label="Main">
            {nav.map((item) => (
              <a
                key={item.href}
                className={`ss-menu-link${isActive(path, item.href) ? " ss-nav-link-active" : ""}`}
                href={item.href}
                aria-current={isActive(path, item.href) ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </a>
            ))}
          </nav>
          {guides && (
            <div className="ss-menu-group">
              <h3 className="ss-menu-group-label">{guides.label}</h3>
              {guides.items.map((item) => (
                <a key={item.href} className="ss-menu-link" href={item.href} onClick={() => setMenuOpen(false)}>
                  {item.label}
                </a>
              ))}
            </div>
          )}
          {(config.footerGroups ?? [])
            .filter((group) => group.title === "Product" || group.title === "Legal")
            .map((group) => (
              <div key={group.title} className="ss-menu-group">
                <h3 className="ss-menu-group-label">{group.title}</h3>
                {group.links.map((link) => (
                  <a key={link.href} className="ss-menu-link" href={link.href} onClick={() => setMenuOpen(false)}>
                    {link.label}
                  </a>
                ))}
              </div>
            ))}
          <p className="ss-menu-smallprint">{config.footerNote ?? ""}</p>
        </div>
      )}
    </>
  );
}

export function SiteHeader({ config, path, currentPath, strings }: ChromeProps) {
  const pathname = usePathname();
  const activePath = currentPath ?? path ?? pathname ?? "/";
  return (
    <header className="ss-header">
      <a className="ss-skip" href="#main">
        {strings.skipToContent}
      </a>
      <div className="ss-bar">
        <BrandMark config={config} />
        <SiteNav config={config} path={activePath} strings={strings} />
      </div>
    </header>
  );
}

export function SiteFooter({ config, strings }: Pick<ChromeProps, "config" | "strings">) {
  const groups = config.footerGroups ?? [];
  return (
    <footer className="ss-footer">
      <div className="ss-footer-inner">
        <BrandMark config={config} />
        <div className="ss-footer-brand">
          <p className="ss-footer-tagline">{config.footerNote ?? ""}</p>
        </div>
        {groups.map((group) => (
          <nav key={group.title} className="ss-footer-col" aria-label={group.title}>
            <h3 className="ss-footer-heading">{group.title}</h3>
            <ul className="ss-footer-links">
              {group.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <p className="ss-footer-smallprint">
        {config.footerNote ?? ""}
        {config.contactEmail ? ` · ${config.contactEmail}` : ""}
      </p>
    </footer>
  );
}
