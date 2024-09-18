'use strict';
/** Wallpaper rotation on a timer. nextRunAt is persisted across restarts. */
const wallpaper = require('./wallpaper');

const MIN_INTERVAL = 1;
const MAX_INTERVAL = 60 * 24;

class Rotation {
  /**
   * @param {object} deps
   * @param {import('./store').Store} deps.store
   * @param {import('./cache').Cache} deps.cache
   * @param {() => (object|null)} deps.getCatalog returns the built catalogue
   * @param {(event: object) => void} deps.onChange notified after each apply
   */
  constructor({ store, cache, getCatalog, onChange }) {
    this.store = store;
    this.cache = cache;
    this.getCatalog = getCatalog;
    this.onChange = onChange || (() => {});
    this.timer = null;
    this.applying = false;
  }

  get config() {
    return this.store.get('rotation');
  }

  /** Starts or stops the timer to match the stored config. */
  sync() {
    this._clear();
    const { enabled, intervalMinutes } = this.config;
    if (!enabled) {
      this.store.patch({ rotation: { nextRunAt: null } });
      this.onChange({ type: 'rotation', rotation: this.config });
      return;
    }

    const interval = this._intervalMs(intervalMinutes);
    let nextRunAt = this.config.nextRunAt;
    if (!nextRunAt || nextRunAt > Date.now() + interval) {
      nextRunAt = Date.now() + interval;
      this.store.patch({ rotation: { nextRunAt } });
    }

    this._arm(nextRunAt);
    this.onChange({ type: 'rotation', rotation: this.config });
  }

  _intervalMs(minutes) {
    const m = Math.min(Math.max(Number(minutes) || 60, MIN_INTERVAL), MAX_INTERVAL);
    return m * 60 * 1000;
  }

  _arm(nextRunAt) {
    this._clear();
    // Cap each hop so a suspended machine cannot overshoot by hours unnoticed,
    // and so we stay well inside the 32-bit setTimeout ceiling.
    const delay = Math.min(Math.max(nextRunAt - Date.now(), 0), 60 * 1000);
    this.timer = setTimeout(() => {
      if (Date.now() >= nextRunAt) this._tick();
      else this._arm(nextRunAt);
    }, delay);
    if (this.timer.unref) this.timer.unref();
  }

  _clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  async _tick() {
    try {
      await this.applyNext();
    } catch (err) {
      console.error('[rotation] skipped a turn:', err.message);
      this.onChange({ type: 'rotation-error', message: err.message });
    }
    if (this.config.enabled) {
      const nextRunAt = Date.now() + this._intervalMs(this.config.intervalMinutes);
      this.store.patch({ rotation: { nextRunAt } });
      this._arm(nextRunAt);
      this.onChange({ type: 'rotation', rotation: this.config });
    }
  }

  /** Skin ids eligible for the configured source. */
  candidates() {
    const catalog = this.getCatalog();
    if (!catalog) return [];
    const { source } = this.config;

    if (source === 'favorites') {
      const favorites = new Set(this.store.get('favorites'));
      return catalog.skins.filter((s) => favorites.has(s.id)).map((s) => s.id);
    }
    if (source === 'all') return catalog.skins.map((s) => s.id);

    const [kind, rawId] = String(source).split(':');
    const id = Number(rawId);
    if (kind === 'champion') {
      return catalog.skins.filter((s) => s.championId === id).map((s) => s.id);
    }
    if (kind === 'skinline') {
      const line = catalog.skinLines.find((l) => l.id === id);
      return line ? [...line.skinIds] : [];
    }
    return [];
  }

  /**
   * Applies the next wallpaper in the rotation.
   * @returns {Promise<object>} the skin that was applied
   */
  async applyNext() {
    if (this.applying) throw new Error('A rotation is already in progress');
    const pool = this.candidates();
    if (pool.length === 0) {
      throw new Error(
        this.config.source === 'favorites'
          ? 'No favourites to rotate.'
          : 'Rotation source is empty.'
      );
    }

    const { lastAppliedId, shuffle } = this.config;
    let nextId;
    if (shuffle) {
      const choices = pool.length > 1 ? pool.filter((id) => id !== lastAppliedId) : pool;
      nextId = choices[Math.floor(Math.random() * choices.length)];
    } else {
      const i = pool.indexOf(lastAppliedId);
      nextId = pool[(i + 1) % pool.length];
    }

    this.applying = true;
    try {
      const skin = await this.apply(nextId);
      return skin;
    } finally {
      this.applying = false;
    }
  }

  /**
   * Downloads (if needed) and applies one specific skin's art.
   * @param {number} skinId
   */
  async apply(skinId) {
    const catalog = this.getCatalog();
    if (!catalog) throw new Error('The art catalogue is still loading.');

    const skin = catalog.skins.find((s) => s.id === Number(skinId));
    if (!skin) throw new Error(`Unknown skin id ${skinId}`);

    const variant = this.store.get('variant');
    const assetPath = skin[variant] || skin.uncentered;
    const file = await this.cache.image(assetPath);
    const result = await wallpaper.set(file, this.store.get('fit'));

    this.store.patch({ rotation: { lastAppliedId: skin.id } });
    this.onChange({ type: 'applied', skinId: skin.id, method: result.method });
    return skin;
  }

  stop() {
    this._clear();
  }
}

module.exports = { Rotation, MIN_INTERVAL, MAX_INTERVAL };
