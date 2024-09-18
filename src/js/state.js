/** Renderer state and actions. */
import { toast } from './ui.js';

const lr = window.lr;

export const state = {
  /** @type {object|null} */ catalog: null,
  /** @type {object|null} */ settings: null,
  /** @type {object|null} */ info: null,
  /** @type {Map<number, object>} */ skinById: new Map(),
  /** @type {Map<number, object>} */ championById: new Map(),
  /** @type {Map<number, object>} */ lineById: new Map(),
  /** @type {Map<number, object>} */ universeById: new Map(),
  /** @type {Set<number>} */ favorites: new Set(),
  /** Skin currently on the desktop, so the grid can mark it. */
  currentSkinId: null,
  applying: false,
  error: null,
};

// --------------------------------------------------------------- subscriptions

const listeners = new Set();

/** @returns {() => void} unsubscribe */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(reason = 'change') {
  for (const fn of listeners) {
    try {
      fn(reason);
    } catch (err) {
      console.error('[state] listener failed:', err);
    }
  }
}

// -------------------------------------------------------------------- loading

export async function load() {
  state.info = await lr.info();
  state.settings = await lr.settings.get();
  syncFromSettings();

  const catalog = await lr.catalog.get();
  adoptCatalog(catalog);
  emit('loaded');
}

function adoptCatalog(catalog) {
  state.catalog = catalog;
  state.skinById = new Map(catalog.skins.map((s) => [s.id, s]));
  state.championById = new Map(catalog.champions.map((c) => [c.id, c]));
  state.lineById = new Map(catalog.skinLines.map((l) => [l.id, l]));
  state.universeById = new Map(catalog.universes.map((u) => [u.id, u]));
}

function syncFromSettings() {
  state.favorites = new Set(state.settings.favorites || []);
  state.currentSkinId = state.settings.rotation?.lastAppliedId ?? null;
}

export async function refreshCatalog() {
  const catalog = await lr.catalog.refresh();
  adoptCatalog(catalog);
  emit('catalog');
}

/** Re-reads settings from main, e.g. after the tray toggled rotation. */
export function adoptSettings(settings) {
  state.settings = settings;
  syncFromSettings();
  emit('settings');
}

// -------------------------------------------------------------------- actions

/** Applies a skin's art as the desktop wallpaper. */
export async function applyWallpaper(skinId) {
  if (state.applying) return;
  state.applying = true;
  emit('applying');

  try {
    const skin = state.skinById.get(Number(skinId));
    await lr.wallpaper.apply(skinId);
    state.currentSkinId = Number(skinId);
    toast(skin ? `${skin.name} applied` : 'Wallpaper applied');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    state.applying = false;
    emit('applied');
  }
}

export async function nextWallpaper() {
  if (state.applying) return;
  state.applying = true;
  emit('applying');
  try {
    const result = await lr.rotation.next();
    state.currentSkinId = result.skinId;
    toast(`${result.name} applied`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    state.applying = false;
    emit('applied');
  }
}

export async function toggleFavorite(skinId) {
  try {
    const { favorited, favorites } = await lr.favorites.toggle(skinId);
    state.favorites = new Set(favorites);
    if (state.settings) state.settings.favorites = favorites;
    emit('favorites');
    return favorited;
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
}

export async function patchSettings(patch) {
  try {
    state.settings = await lr.settings.patch(patch);
    syncFromSettings();
    emit('settings');
  } catch (err) {
    toast(err.message, 'error');
  }
}

export async function saveImage(skinId) {
  try {
    const variant = state.settings?.variant || 'uncentered';
    const { saved, filePath } = await lr.image.save(skinId, variant);
    if (saved) toast(`Saved to ${filePath}`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

export async function revealImage(skinId) {
  try {
    await lr.image.reveal(skinId, state.settings?.variant || 'uncentered');
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ------------------------------------------------------------------- selectors

/** URL for a skin's art in a given variant. */
export function artUrl(skin, variant = 'centered') {
  if (!skin) return '';
  return lr.image.url(skin[variant] || skin.uncentered);
}

export function championArtUrl(champion) {
  return champion?.portrait ? lr.image.url(champion.portrait) : '';
}

export function skinsForChampion(championId) {
  if (!state.catalog) return [];
  return state.catalog.skins.filter((s) => s.championId === Number(championId));
}

export function skinsForLine(lineId) {
  const line = state.lineById.get(Number(lineId));
  if (!line) return [];
  return line.skinIds.map((id) => state.skinById.get(id)).filter(Boolean);
}

export function skinsForUniverse(universeId) {
  const universe = state.universeById.get(Number(universeId));
  if (!universe) return [];
  const seen = new Set();
  const out = [];
  for (const lineId of universe.lineIds) {
    for (const skin of skinsForLine(lineId)) {
      if (seen.has(skin.id)) continue;
      seen.add(skin.id);
      out.push(skin);
    }
  }
  return out;
}

export function favoriteSkins() {
  if (!state.catalog) return [];
  return state.catalog.skins.filter((s) => state.favorites.has(s.id));
}

/** Representative skins for a collection tile mosaic. */
export function previewSkins(skins, count = 3) {
  const ranked = [...skins].sort((a, b) => Number(a.isBase) - Number(b.isBase));
  return ranked.slice(0, count);
}

/**
 * Searches champions and skins by name.
 * @param {string} query
 */
export function search(query) {
  const q = query.trim().toLowerCase();
  if (!q || !state.catalog) return { champions: [], skins: [] };

  const champions = state.catalog.champions.filter(
    (c) => c.name.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)
  );

  const skins = state.catalog.skins.filter(
    (s) => s.name.toLowerCase().includes(q) || s.championName.toLowerCase().includes(q)
  );

  // Exact-ish matches first, then alphabetical, so "ahri" leads with Ahri.
  const rank = (name) => {
    const n = name.toLowerCase();
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    return 2;
  };
  skins.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));

  return { champions, skins };
}

/** Human label for a rotation source value. */
export function rotationSourceLabel(source) {
  if (source === 'favorites') return 'Favourites';
  if (source === 'all') return 'All splash art';
  const [kind, id] = String(source).split(':');
  if (kind === 'champion') return state.championById.get(Number(id))?.name || 'A champion';
  if (kind === 'skinline') return state.lineById.get(Number(id))?.name || 'A skin line';
  return source;
}
