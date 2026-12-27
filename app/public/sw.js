/* Levelstone: shows alerts as phone notifications (stock running out, a warm freezer). Nothing is cached. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let m = { title: "Levelstone", body: "", url: "/", tag: "levelstone" };
  try { m = Object.assign(m, event.data ? event.data.json() : {}); } catch (_) { m.body = event.data ? event.data.text() : ""; }
  event.waitUntil(self.registration.showNotification(m.title, {
    body: m.body, tag: m.tag, renotify: true, icon: "/app-icon/192.png", badge: "/app-icon/192.png", data: { url: m.url },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.location.origin) && "focus" in c) { c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
