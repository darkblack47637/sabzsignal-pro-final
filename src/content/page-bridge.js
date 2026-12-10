(() => {
  "use strict";

  if (window.__SSP3_PAGE_BRIDGE_INSTALLED__) return;

  Object.defineProperty(window, "__SSP3_PAGE_BRIDGE_INSTALLED__", {
    value: true,
    writable: false,
    configurable: false
  });

  const script = document.currentScript;
  const token = script?.dataset?.sspToken || "";
  const origin = window.location.origin;

  if (!token) return;

  function emit(type, payload = {}) {
    window.postMessage(
      {
        namespace: "__SSP3_PAGE__",
        token,
        type,
        payload,
        ts: Date.now()
      },
      origin
    );
  }

  function announceUrl() {
    emit("URL_CHANGED", {
      href: window.location.href,
      title: document.title
    });
  }

  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;

  history.pushState = function patchedPushState(...args) {
    const result = originalPushState.apply(this, args);
    queueMicrotask(announceUrl);
    return result;
  };

  history.replaceState = function patchedReplaceState(...args) {
    const result = originalReplaceState.apply(this, args);
    queueMicrotask(announceUrl);
    return result;
  };

  window.addEventListener("popstate", announceUrl);
  window.addEventListener("hashchange", announceUrl);

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        emit("DOM_READY", {
          href: window.location.href,
          title: document.title
        });
      },
      { once: true }
    );
  } else {
    emit("DOM_READY", {
      href: window.location.href,
      title: document.title
    });
  }

  announceUrl();
})();