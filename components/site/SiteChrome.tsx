"use client";

// The site's shared chrome: header and footer, designed for Video
// Compressor's daylight-bench look — a flat bar on the pale ground with the
// brass square mark, grouped links, one main action at the right, and a slate
// footer band with three link groups.
//
// Contract kept: SiteHeader/SiteFooter signatures, config.nav with
// aria-current, config.brandLogo, config.footerGroups, named links and
// buttons; every top-level route reachable from the header or footer.

import { useState } from "react";
import { usePathname } from "next/navigation";
import { normalizeRoutePath, type Route, type SiteConfig } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";
import { AccountArea } from "../AccountArea";

export function SiteHeader({
  config,
  route,
  currentPath,
}: {
  config: SiteConfig;
  route: Route;
  currentPath?: string;
}) {
  const s = uiStringsFor(config.language);
  const [menuOpen, setMenuOpen] = useState(false);
  // aria-current reads the path the visitor is actually on, taken by the
  // header itself; currentPath is only the prerender fallback.
  const pathname = usePathname() ?? currentPath ?? route.path;
  const here = normalizeRoutePath(pathname);
  const isHome = here === "/";
  const navItems = config.nav.filter((item) => normalizeRoutePath(item.href) !== "/");

  return (
    <header className="site-header">
      <nav className="site-header__bar" aria-label={s.mainNav}>
        <a className="site-header__brand" href="/" aria-label="Video Compressor home">
          {config.brandLogo ? (
            <img className="brand-logo" src={config.brandLogo} alt="Video Compressor" />
          ) : (
            <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
              <path d="M9 9 H55 V37 L37 55 H9 Z" fill="#14181D" />
              <path d="M55 37 L37 55 H55 Z" fill="#9A6700" />
            </svg>
          )}
          <span className="site-header__word">Video Compressor</span>
        </a>

        <ul className="site-header__links">
          {(config.navGroups ?? []).map((group) => (
            <li key={group.label} className="site-header__group">
              <details>
                <summary>{group.label}</summary>
                <ul className="site-header__dropdown">
                  {group.items.map((item) => (
                    <li key={item.href}>
                      <a href={item.href} aria-current={here === normalizeRoutePath(item.href) ? "page" : undefined}>
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
          {navItems.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                aria-current={here === normalizeRoutePath(item.href) ? "page" : undefined}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="site-header__actions">
          <AccountArea />
          {isHome ? (
            <a className="btn btn--primary site-header__cta" href="#tool">
              {s.startReady}
            </a>
          ) : (
            <a className="btn btn--primary site-header__cta" href="/#tool">
              {s.startReady}
            </a>
          )}
          <button
            type="button"
            className="site-header__menu"
            aria-expanded={menuOpen}
            aria-controls="site-header-menu"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span className="site-header__burger" aria-hidden="true" />
            <span className="sr-only">
              {menuOpen ? s.closeMenu : s.openMenu}
            </span>
          </button>
        </div>
      </nav>

      {menuOpen && (
        <div id="site-header-menu" className="site-header__drawer" role="dialog" aria-modal="true">
          <nav aria-label={s.mainNav}>
            <ul>
              {navItems.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    aria-current={here === normalizeRoutePath(item.href) ? "page" : undefined}
                    onClick={() => setMenuOpen(false)}
                  >
                    {item.label}
                  </a>
                </li>
              ))}
              {(config.navGroups ?? []).flatMap((group) =>
                group.items.map((item) => (
                  <li key={item.href}>
                    <a href={item.href} onClick={() => setMenuOpen(false)}>
                      {item.label}
                    </a>
                  </li>
                )),
              )}
              <li>
                <a href="/contact/" onClick={() => setMenuOpen(false)}>
                  Contact
                </a>
              </li>
            </ul>
          </nav>
          <AccountArea layout="list" />
          <a className="btn btn--primary site-header__drawer-cta" href={isHome ? "#tool" : "/#tool"}>
            {s.startReady}
          </a>
        </div>
      )}
    </header>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  const s = uiStringsFor(config.language);
  const note =
    config.footerNote ||
    "Video Compressor is an independent site run by its owner. Your video is compressed in your own browser and this site never stores it.";

  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div className="site-footer__groups">
          {(config.footerGroups ?? []).map((group) => (
            <nav key={group.title} className="site-footer__group" aria-label={group.title}>
              <h4 className="site-footer__title">{group.title}</h4>
              <ul>
                {group.links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <p className="site-footer__note">{note}.</p>
        <p className="site-footer__small">
          <a href="https://shipsite.ai">Built on ShipSite</a> · Compression runs on your device.
          {" · "}{config.contactEmail ?? "hello@videocompressor.cc"}
        </p>
      </div>
    </footer>
  );
}
