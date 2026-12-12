/// <reference lib="webworker" />
import { createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import {
  handleActivate,
  handleDoneAction,
  handleInstall,
  handleMessage,
  handleNotificationClick,
  handlePush,
} from './sw-handlers';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('install', (event) => {
  event.waitUntil(handleInstall(self, self.caches));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(handleActivate(self.clients, self.caches));
});

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api(\/|$)/, /^\/health(\/|$)/, /^\/test(\/|$)/, /\/[^/?]+\.[^/?]+$/, /__/],
  }),
);

registerRoute(
  ({ request }) => request.destination === 'font',
  new CacheFirst({ cacheName: 'ember-fonts' }),
);

// Guide voice clips (`public/voice/`) stay out of the precache; the page fetches the current language's clips when
// voice is turned on and they are cache-first from then on. A clip's name holds the hash of its text and of the voice
// settings, so a re-render gets new URLs.
registerRoute(
  ({ url }) => /^\/voice\/[a-z]{2}\/[0-9a-f]+-[0-9a-f]+\.webm$/.test(url.pathname),
  new CacheFirst({ cacheName: 'ember-voice' }),
);

self.addEventListener('push', (event) => {
  event.waitUntil(handlePush(event.data, self.registration));
});

self.addEventListener('notificationclick', (event) => {
  event.waitUntil(
    event.action === 'done'
      ? handleDoneAction(event.notification, self.registration, self.clients, self.location.origin)
      : handleNotificationClick(event.notification, self.clients, self.location.origin),
  );
});

self.addEventListener('message', (event) => {
  event.waitUntil(handleMessage(event.data, self));
});
