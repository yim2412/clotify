/* 서비스 워커: 푸시 받기 → 휴대폰 안에 저장 → 알림 띄우기. 앱 화면은 오프라인에서도 열리게 보관한다. */
importScripts("config.js", "lib.js", "db.js");

const CACHE = "clotify-shell-v1";
const SHELL = [
  "./", "index.html", "style.css", "app.js", "lib.js", "db.js", "config.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/badge-96.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// 네트워크 먼저, 안 되면 보관본. 웹만 다시 올려도 다음 실행에 바로 반영되게.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    } catch (e) {
      const hit = await caches.match(req, { ignoreSearch: true });
      return hit || (req.mode === "navigate" ? caches.match("index.html") : Response.error());
    }
  })());
});

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let raw = {};
    try {
      raw = event.data ? event.data.json() : {};
    } catch (e) {
      raw = { title: "알림", summary: [event.data ? event.data.text() : ""] };
    }
    const item = ClotifyLib.normalize(raw);
    try {
      await ClotifyDB.put(item);
    } catch (e) {
      // 저장에 실패해도 알림은 띄운다 — 크롬은 푸시마다 알림을 요구한다
    }
    let group = [];
    if (item.kind === "digest" && item.group) {
      try { group = await ClotifyDB.byGroup(item.group); } catch (e) { group = []; }
    }
    const n = ClotifyLib.notificationFor(item, group);
    await self.registration.showNotification(n.title, n.options);
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    wins.forEach((w) => w.postMessage({ type: "new-item", id: item.id }));
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "./", self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) {
        await w.focus();
        w.postMessage({ type: "open", url: url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});

// 브라우저가 구독을 바꾸면 PC 에 등록된 코드가 더는 맞지 않는다. 새 코드를 만들어 두고 앱이 알려 준다.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    try {
      const sub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: ClotifyLib.urlB64ToBytes(self.CLOTIFY_CONFIG.vapidPublicKey),
      });
      await ClotifyDB.setMeta("relink", ClotifyLib.subscriptionCode(sub.toJSON()));
    } catch (e) {
      await ClotifyDB.setMeta("relink", "");
    }
  })());
});
