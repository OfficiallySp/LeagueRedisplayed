'use strict';
/** Renderer/main IPC bridge. */
const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result || result.ok !== true) {
    throw new Error(result?.error || `${channel} failed`);
  }
  return result.value;
}

const EVENTS = new Set(['toast', 'rotation:event', 'settings:changed', 'catalog:invalidated']);

contextBridge.exposeInMainWorld('lr', {
  info: () => invoke('app:info'),

  catalog: {
    get: () => invoke('catalog:get'),
    refresh: () => invoke('catalog:refresh'),
  },

  settings: {
    get: () => invoke('settings:get'),
    patch: (patch) => invoke('settings:patch', patch),
  },

  favorites: {
    toggle: (skinId) => invoke('favorites:toggle', skinId),
  },

  wallpaper: {
    apply: (skinId) => invoke('wallpaper:apply', skinId),
  },

  rotation: {
    next: () => invoke('rotation:next'),
  },

  image: {
    save: (skinId, variant) => invoke('image:save', { skinId, variant }),
    reveal: (skinId, variant) => invoke('image:reveal', { skinId, variant }),
    url: (assetPath) => (assetPath ? `lr-img://asset/${encodeURI(assetPath)}` : ''),
  },

  cache: {
    stats: () => invoke('cache:stats'),
    clear: () => invoke('cache:clear'),
  },

  win: {
    minimize: () => invoke('window:minimize'),
  },

/** @returns {() => void} unsubscribe */
  on(channel, listener) {
    if (!EVENTS.has(channel)) throw new Error(`Unknown event: ${channel}`);
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});
