'use strict';
/** JSON settings store with atomic writes. */
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  // Which art variant to prefer when applying a wallpaper.
  variant: 'uncentered', // 'uncentered' | 'centered' | 'loadscreen'
  fit: 'fill', // 'fill' | 'fit' | 'stretch' | 'center' | 'span'
  favorites: [], // skin ids
  rotation: {
    enabled: false,
    intervalMinutes: 60,
    source: 'favorites', // 'favorites' | 'all' | 'champion:<id>' | 'skinline:<id>'
    shuffle: true,
    lastAppliedId: null,
    nextRunAt: null,
  },
  closeToTray: true,
  launchAtLogin: false,
  windowBounds: null,
};

function deepMerge(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) {
    return override === undefined ? base : override;
  }
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(override)) {
    out[k] = k in out && !Array.isArray(v) && typeof v === 'object' && v !== null
      ? deepMerge(out[k], v)
      : v;
  }
  return out;
}

class Store {
  /** @param {string} file absolute path to the JSON file */
  constructor(file) {
    this.file = file;
    this.data = { ...DEFAULTS };
    this._timer = null;
    this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      this.data = deepMerge(DEFAULTS, JSON.parse(raw));
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error('[store] unreadable config, starting from defaults:', err.message);
      }
      this.data = { ...DEFAULTS, rotation: { ...DEFAULTS.rotation }, favorites: [] };
    }
  }

  get all() {
    return this.data;
  }

  get(key) {
    return this.data[key];
  }

  /** Shallow-merges a patch into the root of the store, then persists. */
  patch(patch) {
    this.data = deepMerge(this.data, patch);
    this.save();
    return this.data;
  }

/** @returns {boolean} true if favourited after toggle */
  toggleFavorite(skinId) {
    const id = Number(skinId);
    const i = this.data.favorites.indexOf(id);
    if (i === -1) this.data.favorites.push(id);
    else this.data.favorites.splice(i, 1);
    this.save();
    return i === -1;
  }

  save({ immediate = false } = {}) {
    if (this._timer) clearTimeout(this._timer);
    if (immediate) return this._write();
    this._timer = setTimeout(() => this._write(), 250);
  }

  _write() {
    this._timer = null;
    const tmp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] failed to save config:', err.message);
      try { fs.unlinkSync(tmp); } catch { /* nothing to clean up */ }
    }
  }

  /** Flush any pending debounced write. Call before quitting. */
  flush() {
    if (this._timer) this._write();
  }
}

module.exports = { Store, DEFAULTS };
