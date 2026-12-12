// RoadMate service worker — caches the app shell so it opens fast from the Home Screen.
// Live location / requests always come from the network, never from cache.
const CACHE = "roadmate-v60";
const SHELL = ["./", "./index.html", "./manifest.json", "./icon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

// v60 refresh button: activate a waiting update immediately when asked.
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Never cache API / realtime / map tiles
  if (url.origin !== self.location.origin) return;
  if (e.request.mode === "navigate" || url.pathname.endsWith("index.html") || url.pathname.endsWith("/")) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request))
  );
});

// Push notifications (v13 alert shifts). Payload carries help type, offer
// and approximate distance only — never exact coordinates.
self.addEventListener("push", (e) => {
  let data = { title: "RoadMate", body: "A driver near you needs help.", url: "./?view=offers" };
  try { data = { ...data, ...e.data.json() }; } catch (_) {}
  // v43: also tell any open RoadMate window to poll offers now, so an
  // alerts-on (not live) driver sees the offer in-app, not only as a banner.
  const pingClients = clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((list) => list.forEach((c) => c.postMessage({
      type: "push-offer", requestId: data.requestId || null, kind: data.kind || null
    }))).catch(() => {});
  e.waitUntil(Promise.all([pingClients, self.registration.showNotification(data.title, {
    body: data.body,
    icon: "icon.svg",
    badge: "icon.svg",
    tag: data.kind === "call" && data.requestId
      ? "roadmate-call-" + data.requestId
      : data.requestId ? "roadmate-request-" + data.requestId : "roadmate-alert",
    renotify: true,
    silent: false,
    vibrate: [250, 100, 250, 100, 400],
    // Android/Chrome show Accept/Decline buttons on the notification.
    // iOS Home Screen web apps ignore actions: tapping opens RoadMate
    // straight on that offer with Accept/Ignore ready inside.
    actions: data.kind === "call" ? [] : data.requestId ? [
      { action: "accept", title: "Accept" },
      { action: "ignore", title: "Decline" }
    ] : [],
    data: { url: data.url || "./?view=offers", requestId: data.requestId || null, kind: data.kind || null }
  })]));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  // Accept/Ignore buttons (Android/Chrome) or plain tap (iOS). The service
  // worker has no signed-in session, so it never accepts by itself: it
  // hands the action + request id to the app, which runs the secure
  // accept_help_request RPC with the driver's auth.
  if (e.notification.data.kind === "call") {
    const callTarget = new URL(e.notification.data.url || "./?view=call", self.registration.scope).href;
    e.waitUntil(
      clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
        for (const client of list) {
          if (client.url.startsWith(self.registration.scope) && "focus" in client) {
            client.postMessage({ type: "incoming-call", requestId: e.notification.data.requestId || null });
            return client.focus();
          }
        }
        return clients.openWindow(callTarget);
      })
    );
    return;
  }
  const action = e.action === "accept" || e.action === "ignore" ? e.action : null;
  const requestId = e.notification.data.requestId || null;
  let path = e.notification.data.url || "./?view=offers";
  if (action && requestId) {
    path = "./?view=offers&action=" + action + "&request=" + encodeURIComponent(requestId);
  } else if (requestId) {
    path = "./?view=offers&request=" + encodeURIComponent(requestId);
  }
  const target = new URL(path, self.registration.scope).href;
  if (action === "ignore") {
    // One-tap silent decline: do NOT open the app (driver may be on a trip).
    // Remember the declined id on-device so it never re-pops; nothing is
    // sent to the server, so the requester is never told who declined.
    e.waitUntil((async () => {
      try {
        const cache = await caches.open("roadmate-declined");
        const prev = await cache.match("declined");
        const list = prev ? await prev.json().catch(() => []) : [];
        if (requestId && !list.includes(requestId)) list.push(requestId);
        await cache.put("declined", new Response(JSON.stringify(list.slice(-200)),
          { headers: { "Content-Type": "application/json" } }));
      } catch (_) {}
      const list = await clients.matchAll({ type: "window", includeUncontrolled: true });
      list.forEach((c) => c.postMessage({ type: "notification-action", action, requestId }));
    })());
    return;
  }
  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.registration.scope) && "focus" in client) {
          client.postMessage({ type: "notification-action", action, requestId });
          return client.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});

// If the push service rotates this device's subscription, tell any open
// RoadMate window to re-save it; if none is open, the app re-saves on its
// next launch while a shift is active (restoreAlertShift).
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      list.forEach((client) => client.postMessage({ type: "push-resubscribe" }));
    })
  );
});
