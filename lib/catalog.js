'use strict';
/** Builds the art catalogue from Community Dragon feeds. */
const { CDRAGON } = require('./cache');

const GAME_DATA = `${CDRAGON}/v1`;
const DDRAGON_VERSIONS = 'https://ddragon.leagueoflegends.com/api/versions.json';

const TTL = {
  catalog: 12 * 60 * 60 * 1000, // 12h
  version: 6 * 60 * 60 * 1000,
};

/** Rarity tiers in ascending order, with the labels the client uses. */
const RARITIES = {
  kNoRarity: null,
  kRare: 'Rare',
  kEpic: 'Epic',
  kLegendary: 'Legendary',
  kMythic: 'Mythic',
  kUltimate: 'Ultimate',
  kExalted: 'Exalted',
  kTranscendent: 'Transcendent',
};

/**
 * Turns a game-data asset path into a Community Dragon-relative one.
 * `/lol-game-data/assets/ASSETS/Characters/...` -> `assets/characters/...`
 */
function assetPath(p) {
  if (!p || typeof p !== 'string') return null;
  const stripped = p.replace(/^\/lol-game-data\/assets\//i, '');
  return stripped ? stripped.toLowerCase() : null;
}

/**
 * @param {import('./cache').Cache} cache
 * @returns {Promise<object>} the compact catalogue
 */
async function build(cache) {
  const [champRaw, skinRaw, lineRaw, universeRaw, patch] = await Promise.all([
    cache.json('champion-summary', `${GAME_DATA}/champion-summary.json`, TTL.catalog),
    cache.json('skins', `${GAME_DATA}/skins.json`, TTL.catalog, compactSkins),
    cache.json('skinlines', `${GAME_DATA}/skinlines.json`, TTL.catalog),
    cache.json('universes', `${GAME_DATA}/universes.json`, TTL.catalog),
    latestPatch(cache),
  ]);

  // `champion-summary` carries a sentinel id of -1 for "no champion", plus
  // one namespaced duplicate per champion for other game modes (`Jade_Lux`,
  // id 60099). Those reuse the same art, so they would show up as a second
  // Lux in the grid. Real champion aliases never contain an underscore.
  const champions = champRaw
    .filter((c) => c.id > 0 && !c.alias.includes('_'))
    .map((c) => ({
      id: c.id,
      name: c.name,
      title: c.description || '',
      alias: c.alias,
      roles: c.roles || [],
      portrait: assetPath(c.squarePortraitPath),
      skinCount: 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const byChampion = new Map(champions.map((c) => [c.id, c]));

  // Skin id is championId * 1000 + skinNumber; the feed has no champion field.
  const skins = [];
  for (const s of skinRaw) {
    const championId = Math.floor(s.id / 1000);
    const champion = byChampion.get(championId);
    if (!champion || !s.uncentered) continue;
    champion.skinCount += 1;
    skins.push({ ...s, championId, championName: champion.name });
  }
  skins.sort((a, b) => a.id - b.id);

  // Only keep skin lines that actually have art behind them.
  const lineMembers = new Map();
  for (const skin of skins) {
    for (const lineId of skin.lines) {
      if (!lineMembers.has(lineId)) lineMembers.set(lineId, []);
      lineMembers.get(lineId).push(skin.id);
    }
  }

  const skinLines = lineRaw
    .filter((l) => l.id > 0 && l.name && lineMembers.has(l.id))
    .map((l) => ({
      id: l.id,
      name: l.name,
      description: l.description || '',
      skinIds: lineMembers.get(l.id),
    }));

  const lineById = new Map(skinLines.map((l) => [l.id, l]));

  const universes = universeRaw
    .filter((u) => u.id > 0 && u.name)
    .map((u) => {
      const lineIds = (u.skinSets || []).filter((id) => lineById.has(id));
      const skinCount = lineIds.reduce((n, id) => n + lineById.get(id).skinIds.length, 0);
      return {
        id: u.id,
        name: u.name,
        description: u.description || '',
        lineIds,
        skinCount,
      };
    })
    .filter((u) => u.lineIds.length > 0);

  return {
    patch,
    builtAt: Date.now(),
    champions: champions.filter((c) => c.skinCount > 0),
    skins,
    skinLines,
    universes,
    rarities: RARITIES,
  };
}

/** Reduces Riot's skin feed to the fields the app renders. */
function compactSkins(raw) {
  return Object.values(raw).map((s) => ({
    id: s.id,
    name: s.name,
    isBase: Boolean(s.isBase),
    rarity: RARITIES[s.rarity] ?? null,
    legacy: Boolean(s.isLegacy),
    lines: (s.skinLines || []).map((l) => l.id),
    description: s.description || '',
    uncentered: assetPath(s.uncenteredSplashPath),
    centered: assetPath(s.splashPath),
    tile: assetPath(s.tilePath),
    loadscreen: assetPath(s.loadScreenPath),
  }));
}

/** The live patch number, shown in the UI so a stale cache is visible. */
async function latestPatch(cache) {
  try {
    const versions = await cache.json('versions', DDRAGON_VERSIONS, TTL.version);
    return Array.isArray(versions) && versions.length ? versions[0] : null;
  } catch {
    return null;
  }
}

module.exports = { build, assetPath, RARITIES };
