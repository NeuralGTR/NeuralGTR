// The phone page's service worker (docs/product/phone.md#notifications), registered for /pair only. It does one
// thing: show the computer's Web Push messages ("Code is waiting for you", "Code finished") and open the phone page
// when one is tapped. No caching, no fetch handler: the page needs the network anyway.

self.addEventListener("push", (event) => {
  let m = null;
  try {
    m = event.data ? event.data.json() : null;
  } catch {
    m = null;
  }
  const title = (m && typeof m.title === "string" && m.title) || "NeuralGTR Code";
  const body = (m && typeof m.body === "string" && m.body) || "A session on your computer needs you.";
  const session = m && typeof m.session === "string" ? m.session : "";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      // One notification per session: a newer one replaces the older.
      tag: session ? `code-${session}` : "code",
      renotify: !!(m && m.kind === "waiting"),
      icon: "/icons/icon-192.png",
      data: { url: "/pair" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).pathname.startsWith("/pair"));
      return open ? open.focus() : self.clients.openWindow("/pair");
    }),
  );
});
