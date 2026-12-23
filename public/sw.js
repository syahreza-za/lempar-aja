const CACHE_NAME = 'lempar-aja-shell-v1';
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Intercept Android PWA Web Share Target POST requests
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const title = String(formData.get('title') || '').trim();
          const text = String(formData.get('text') || '').trim();
          const sharedUrl = String(formData.get('url') || '').trim();
          const media = formData.get('media');

          const shareCache = await caches.open('lempar-aja-share-inbox');
          const combinedText = [title, text, sharedUrl].filter(Boolean).join('\n');

          await shareCache.put(
            '/shared-payload.json',
            new Response(
              JSON.stringify({
                text: combinedText,
                hasMedia: media instanceof File && media.size > 0,
                mediaName: media instanceof File ? media.name : '',
                mediaType: media instanceof File ? media.type : '',
                receivedAt: Date.now(),
              }),
              { headers: { 'Content-Type': 'application/json' } }
            )
          );

          if (media instanceof File && media.size > 0) {
            await shareCache.put(
              '/shared-media',
              new Response(media, {
                headers: {
                  'Content-Type': media.type || 'application/octet-stream',
                  'X-File-Name': encodeURIComponent(media.name || 'shared-file'),
                },
              })
            );
          } else {
            await shareCache.delete('/shared-media');
          }

          return Response.redirect('/?shared=1', 303);
        } catch {
          return Response.redirect('/?shared=error', 303);
        }
      })()
    );
    return;
  }

  // Network-first for navigation and static assets, bypassing API calls
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) {
    return;
  }

  event.respondWith(
    fetch(event.request).catch(() =>
      caches.match(event.request).then((cached) => cached || caches.match('/'))
    )
  );
});
