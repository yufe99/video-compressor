// The selling funnel's one delegate (lib/shipsite-funnel.js, platform-owned: the build writes it from
// shared/selling-funnel.ts FUNNEL_RUNTIME_SOURCE every time). It reports paywall_shown and cta_click from the
// data-shipsite-paywall / data-shipsite-cta marks; the first install on a page wins.
(function () {
  if (typeof window === "undefined") return;
  if (window.__shipsiteFunnel) return;
  window.__shipsiteFunnel = true;

  const seen = new WeakSet();

  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
  }

  function report(track, name, el, props) {
    if (!el || seen.has(el)) return;
    seen.add(el);
    track(name, props);
  }

  function install(track) {
    document.querySelectorAll("[data-shipsite-paywall]").forEach((el) => {
      if (visible(el)) report(track, "paywall_shown", el, { moment: el.getAttribute("data-shipsite-paywall") || "" });
    });
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type !== "childList" && change.type !== "attributes") continue;
        change.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          if (node.matches?.("[data-shipsite-paywall]") && visible(node)) {
            report(track, "paywall_shown", node, { moment: node.getAttribute("data-shipsite-paywall") || "" });
          }
          node.querySelectorAll?.("[data-shipsite-paywall]").forEach((el) => {
            if (visible(el)) report(track, "paywall_shown", el, { moment: el.getAttribute("data-shipsite-paywall") || "" });
          });
        });
      }
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-shipsite-paywall", "hidden", "style"] });

    document.addEventListener("click", (event) => {
      const target = event.target;
      const control = target?.closest?.("[data-shipsite-cta]");
      if (!control) return;
      const props = {};
      for (const attr of control.attributes) {
        if (attr.name.startsWith("data-shipsite-")) props[attr.name.slice("data-shipsite-".length)] = attr.value;
      }
      track("cta_click", props);
    }, true);
  }

  window.__shipsiteFunnelInstall = install;
})();

export function installShipsiteFunnel(track) {
  if (typeof window === "undefined") return;
  if (window.__shipsiteFunnelInstalled) return;
  window.__shipsiteFunnelInstalled = true;
  return window.__shipsiteFunnelInstall(track);
}
