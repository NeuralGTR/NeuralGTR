/**
 * Runs in the top frame of a NeuralGTR page (background.ts registers it for the signed-in server and pages connected before) and
 * passes messages between the page (web/src/lib/browser/client.ts) and the extension. It adds nothing of its own:
 * the service worker checks every call. Only messages the page's own window posts, on its own origin, go through.
 */

// The extension also runs this on pages already open when you sign in or it restarts: the newest copy takes over
// and an earlier one in the same page stops, so a page never has two bridges answering.
const w = window as Window & { __neuralgtrBridgeStop?: () => void };
w.__neuralgtrBridgeStop?.();
startBridge();

function startBridge() {
  const TO = "neuralgtr-browser:to-extension";
  const FROM = "neuralgtr-browser:from-extension";
  const READY = "neuralgtr-browser:ready";

  let port: chrome.runtime.Port | null = null;

  function open(): chrome.runtime.Port {
    if (port) return port;
    const p = chrome.runtime.connect({ name: "neuralgtr-page" });
    p.onMessage.addListener((msg) => window.postMessage({ channel: FROM, msg }, location.origin));
    p.onDisconnect.addListener(() => {
      port = null;
      window.postMessage({ channel: FROM, msg: { type: "disconnected" } }, location.origin);
    });
    port = p;
    return p;
  }

  const onMessage = (ev: MessageEvent) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const d = ev.data as { channel?: string; msg?: unknown } | null;
    if (!d || d.channel !== TO || !d.msg || typeof d.msg !== "object") return;
    try {
      open().postMessage(d.msg);
    } catch {
      // The extension was reloaded or removed: this copy of the bridge can't reach it any more.
      window.postMessage({ channel: FROM, msg: { type: "disconnected" } }, location.origin);
    }
  };
  window.addEventListener("message", onMessage);

  // The page may load before or after the bridge: say it's here now, and again when the page asks.
  const hello = () => window.postMessage({ channel: READY }, location.origin);
  hello();
  document.addEventListener("DOMContentLoaded", hello);

  // A message every 20 s keeps the service worker, and so the port, alive while the page is open.
  const ping = setInterval(() => {
    if (port) port.postMessage({ type: "ping" });
  }, 20_000);

  w.__neuralgtrBridgeStop = () => {
    window.removeEventListener("message", onMessage);
    document.removeEventListener("DOMContentLoaded", hello);
    clearInterval(ping);
    try {
      port?.disconnect();
    } catch {
      // Already gone with an earlier copy of the extension.
    }
    port = null;
  };
}
