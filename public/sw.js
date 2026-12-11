"use strict";

const CACHE_NAME = "futech-qr-scan-v2.2";
const SHELL_ASSETS = [
  "./scan.html",
  "./login.html",
  "./rentals.html",
  "./css/theme.css?v=v2.2",
  "./vendor/bootstrap.min.css",
  "./vendor/bootstrap.bundle.min.js",
  "./vendor/supabase.min.js?v=v2.2",
  "./vendor/qrcodegen.js?v=v2.2",
  "./vendor/jsQR.min.js?v=v2.2",
  "./js/unit_codes.js?v=v2.2",
  "./js/table_tools.js?v=v2.2",
  "./js/attachments.js?v=v2.2",
  "./js/scan.js?v=v2.2",
  "./js/supabase-config.js?v=v2.2",
  "./js/supabase-client.js?v=v2.2",
  "./js/supabase-api.js?v=v2.2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        SHELL_ASSETS.map((assetUrl) =>
          cache.add(new Request(assetUrl, { cache: "reload" })),
        ),
      ),
    ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                (k.startsWith("futech-qr-offline-") ||
                  k.startsWith("futech-qr-scan-")) &&
                k !== CACHE_NAME,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") {
    return;
  }

  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.includes("/api/")) {
    return;
  }

  if (url.pathname.endsWith("/scan.html")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("./scan.html", copy));
          }
          return res;
        })
        .catch(() => caches.match("./scan.html", { ignoreSearch: true })),
    );
    return;
  }

  if (
    SHELL_ASSETS.some((asset) => {
      const normalized = asset.replace(/^\.\//, "/").split("?")[0];
      return url.pathname.endsWith(normalized);
    })
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((hit) => hit || caches.match(req, { ignoreSearch: true })),
        ),
    );
  }
});
