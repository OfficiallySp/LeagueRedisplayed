'use strict';
/** Disk cache for catalogue JSON and splash images. */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const CDRAGON = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default';

/** Community Dragon asset paths are lowercase and rooted; reject anything else. */
const SAFE_ASSET = /^[a-z0-9][a-z0-9._\-/]*\.(jpg|jpeg|png|webp)$/;

class Cache {
  /** @param {string} root absolute cache directory (inside userData) */
  constructor(root) {
    this.root = root;
    this.dataDir = path.join(root, 'data');
    this.imgDir = path.join(root, 'img');
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.imgDir, { recursive: true });
    /** @type {Map<string, Promise<string>>} de-dupes concurrent downloads */
    this._inflight = new Map();
  }

  // ------------------------------------------------------------ JSON catalogue

  /**
   * Reads `name` from the data cache, refreshing from `url` when the cached
   * copy is older than `ttlMs`. Falls back to a stale copy if the network is
   * unavailable, so a failed refresh never empties the app.
   */
  async json(name, url, ttlMs, transform) {
    const file = path.join(this.dataDir, `${name}.json`);
    let stale = null;

    try {
      const stat = await fsp.stat(file);
      const fresh = Date.now() - stat.mtimeMs < ttlMs;
      const body = JSON.parse(await fsp.readFile(file, 'utf8'));
      if (fresh) return body;
      stale = body;
    } catch {
      // fall through to network
    }

    try {
      const res = await fetch(url, { headers: { 'user-agent': 'LeagueRedisplayed' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const raw = await res.json();
      const value = transform ? transform(raw) : raw;
      await this._writeAtomic(file, JSON.stringify(value));
      return value;
    } catch (err) {
      if (stale) {
        console.warn(`[cache] using stale ${name}: ${err.message}`);
        return stale;
      }
      throw err;
    }
  }

  // ----------------------------------------------------------------- images

  /** Maps a Community Dragon asset path to its cache filename. */
  _imageFile(assetPath) {
    const hash = crypto.createHash('sha1').update(assetPath).digest('hex');
    const ext = path.extname(assetPath) || '.jpg';
    return path.join(this.imgDir, `${hash}${ext}`);
  }

  /** @returns {string|null} local path if already cached, else null */
  peek(assetPath) {
    if (!SAFE_ASSET.test(assetPath)) return null;
    const file = this._imageFile(assetPath);
    return fs.existsSync(file) ? file : null;
  }

  /**
   * Resolves an asset path to a local file, downloading it on first use.
   * @param {string} assetPath e.g. `assets/characters/annie/.../annie_splash_uncentered_0.jpg`
   * @returns {Promise<string>} absolute path to the cached image
   */
  async image(assetPath) {
    if (!SAFE_ASSET.test(assetPath) || assetPath.includes('..')) {
      throw new Error(`Rejected asset path: ${assetPath}`);
    }

    const file = this._imageFile(assetPath);
    try {
      const stat = await fsp.stat(file);
      if (stat.size > 0) return file;
    } catch {
      // not cached
    }

    const existing = this._inflight.get(file);
    if (existing) return existing;

    const job = (async () => {
      const url = `${CDRAGON}/${assetPath}`;
      const res = await fetch(url, { headers: { 'user-agent': 'LeagueRedisplayed' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${assetPath}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new Error(`Empty response for ${assetPath}`);
      await this._writeAtomic(file, buf);
      return file;
    })().finally(() => this._inflight.delete(file));

    this._inflight.set(file, job);
    return job;
  }

  async _writeAtomic(file, contents) {
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fsp.writeFile(tmp, contents);
      await fsp.rename(tmp, file);
    } catch (err) {
      await fsp.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  // ------------------------------------------------------------- maintenance

  async stats() {
    let bytes = 0;
    let files = 0;
    for (const dir of [this.dataDir, this.imgDir]) {
      for (const name of await fsp.readdir(dir).catch(() => [])) {
        const stat = await fsp.stat(path.join(dir, name)).catch(() => null);
        if (stat?.isFile()) {
          bytes += stat.size;
          files += 1;
        }
      }
    }
    return { bytes, files };
  }

  /** Deletes every cached image and catalogue file. */
  async clear() {
    for (const dir of [this.dataDir, this.imgDir]) {
      for (const name of await fsp.readdir(dir).catch(() => [])) {
        await fsp.unlink(path.join(dir, name)).catch(() => {});
      }
    }
  }
}

module.exports = { Cache, CDRAGON, SAFE_ASSET };
