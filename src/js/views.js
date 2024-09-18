/** Grid views. */
import {
  el, clear, sectionHead, emptyState, progressiveFill, lazyBackground,
  lazyImage, plural, setBackdrop, debounce,
} from './ui.js';
import {
  state, artUrl, championArtUrl, skinsForChampion, skinsForLine,
  skinsForUniverse, favoriteSkins, previewSkins, search,
} from './state.js';
import { openViewer } from './viewer.js';

const go = (hash) => { window.location.hash = hash; };

const hoverBackdrop = debounce((url) => setBackdrop(url), 90);

// ----------------------------------------------------------------------- cards

function championCard(champion) {
  const frame = el('div', { class: 'card__frame' }, [
    lazyImage(championArtUrl(champion), champion.name),
  ]);

  return el('button', {
    class: 'card card--champion',
    type: 'button',
    onClick: () => go(`#/champion/${champion.id}`),
  }, [
    frame,
    el('div', { class: 'card__meta' }, [
      el('span', { class: 'card__label', text: champion.name }),
      el('span', { class: 'card__sub', text: plural(champion.skinCount, 'skin') }),
    ]),
  ]);
}

/**
 * @param {object} skin
 * @param {object[]} collection the list the viewer should page through
 * @param {number} index
 * @param {boolean} [showChampion] false on a champion page (name is in the header)
 */
function splashCard(skin, collection, index, showChampion = true) {
  const url = artUrl(skin, 'centered');

  const frame = el('div', { class: 'card__frame' }, [
    lazyImage(url, `${skin.championName} · ${skin.name}`),
    state.favorites.has(skin.id) && el('span', { class: 'card__fav', title: 'Favourite' }),
    skin.rarity && el('span', { class: 'card__rarity', text: skin.rarity }),
  ]);

  const sub = showChampion ? skin.championName : (skin.legacy ? 'Legacy' : '');

  return el('button', {
    class: `card card--splash${state.currentSkinId === skin.id ? ' card--current' : ''}`,
    type: 'button',
    title: `${skin.name} · ${skin.championName}`,
    onClick: () => openViewer(collection, index),
    onMouseEnter: () => hoverBackdrop(url),
    onFocus: () => hoverBackdrop(url),
  }, [
    frame,
    el('div', { class: 'card__meta' }, [
      el('span', { class: 'card__label', text: skin.name }),
      sub && el('span', { class: 'card__sub', text: sub }),
    ]),
  ]);
}

function collectionCard({ title, sub, skins, href }) {
  const preview = previewSkins(skins, 3);
  const mosaic = el('div', {
    class: 'mosaic',
    style: { gridTemplateColumns: `repeat(${Math.max(preview.length, 1)}, 1fr)` },
  });
  for (const skin of preview) {
    mosaic.append(lazyBackground(el('div', { class: 'mosaic__cell' }), artUrl(skin, 'centered')));
  }

  return el('button', {
    class: 'card card--collection',
    type: 'button',
    onClick: () => go(href),
    onMouseEnter: () => {
      const first = previewSkins(skins, 1)[0];
      if (first) hoverBackdrop(artUrl(first, 'centered'));
    },
  }, [
    el('div', { class: 'card__frame' }, [
      mosaic,
      el('div', { class: 'card__overlay' }, [
        el('span', { class: 'card__label', text: title }),
        el('span', { class: 'card__sub', text: sub }),
      ]),
    ]),
  ]);
}

// ----------------------------------------------------------------------- grids

function splashGrid(skins, { showChampion = true } = {}) {
  const grid = el('div', { class: 'grid grid--splash' });
  progressiveFill(grid, skins, (skin, i) => splashCard(skin, skins, i, showChampion));
  return grid;
}

// ----------------------------------------------------------------------- views

function championsView() {
  const champions = state.catalog.champions;
  const grid = el('div', { class: 'grid grid--champions' });
  progressiveFill(grid, champions, championCard, 80);

  return [
    sectionHead({
      eyebrow: 'Browse',
      title: 'Champions',
      tally: plural(champions.length, 'champion'),
    }),
    grid,
  ];
}

function championView(id) {
  const champion = state.championById.get(Number(id));
  if (!champion) return [emptyState('Champion not found', 'That champion is not in the catalogue.')];

  const skins = skinsForChampion(champion.id);
  const first = skins[0];
  if (first) setBackdrop(artUrl(first, 'centered'));

  return [
    sectionHead({
      eyebrow: champion.title || 'Champion',
      title: champion.name,
      tally: plural(skins.length, 'piece of splash art', 'pieces of splash art'),
      onBack: () => go('#/champions'),
      backLabel: 'All champions',
    }),
    splashGrid(skins, { showChampion: false }),
  ];
}

function skinLinesView() {
  const lines = [...state.catalog.skinLines].sort((a, b) => a.name.localeCompare(b.name));
  const grid = el('div', { class: 'grid grid--collections' });

  progressiveFill(grid, lines, (line) => collectionCard({
    title: line.name,
    sub: plural(line.skinIds.length, 'skin'),
    skins: skinsForLine(line.id),
    href: `#/skinline/${line.id}`,
  }), 30);

  return [
    sectionHead({
      eyebrow: 'Browse',
      title: 'Skin lines',
      tally: plural(lines.length, 'line'),
      lore: 'Star Guardian, PROJECT, Spirit Blossom, Worlds winners, and the rest.',
    }),
    grid,
  ];
}

function skinLineView(id) {
  const line = state.lineById.get(Number(id));
  if (!line) return [emptyState('Skin line not found', 'That collection is not in the catalogue.')];

  const skins = skinsForLine(line.id);
  if (skins[0]) setBackdrop(artUrl(skins[0], 'centered'));

  return [
    sectionHead({
      eyebrow: 'Skin line',
      title: line.name,
      tally: plural(skins.length, 'skin'),
      lore: line.description,
      onBack: () => go('#/skinlines'),
      backLabel: 'All skin lines',
    }),
    splashGrid(skins),
  ];
}

function universesView() {
  const universes = [...state.catalog.universes].sort((a, b) => a.name.localeCompare(b.name));
  const grid = el('div', { class: 'grid grid--collections' });

  progressiveFill(grid, universes, (universe) => collectionCard({
    title: universe.name,
    sub: plural(universe.skinCount, 'skin'),
    skins: skinsForUniverse(universe.id),
    href: `#/universe/${universe.id}`,
  }), 30);

  return [
    sectionHead({
      eyebrow: 'Browse',
      title: 'Universes',
      tally: plural(universes.length, 'universe'),
      lore: 'Skin lines grouped by shared setting.',
    }),
    grid,
  ];
}

function universeView(id) {
  const universe = state.universeById.get(Number(id));
  if (!universe) return [emptyState('Universe not found', 'That collection is not in the catalogue.')];

  const skins = skinsForUniverse(universe.id);
  if (skins[0]) setBackdrop(artUrl(skins[0], 'centered'));

  const nodes = [
    sectionHead({
      eyebrow: 'Universe',
      title: universe.name,
      tally: plural(skins.length, 'skin'),
      lore: universe.description,
      onBack: () => go('#/universes'),
      backLabel: 'All universes',
    }),
  ];

  if (universe.lineIds.length > 1) {
    const grid = el('div', { class: 'grid grid--collections' });
    for (const lineId of universe.lineIds) {
      const line = state.lineById.get(lineId);
      if (!line) continue;
      grid.append(collectionCard({
        title: line.name,
        sub: plural(line.skinIds.length, 'skin'),
        skins: skinsForLine(lineId),
        href: `#/skinline/${lineId}`,
      }));
    }
    nodes.push(grid);
  } else {
    nodes.push(splashGrid(skins));
  }

  return nodes;
}

function allView() {
  const skins = state.catalog.skins;
  return [
    sectionHead({
      eyebrow: 'Browse',
      title: 'All splash art',
      tally: plural(skins.length, 'piece', 'pieces'),
    }),
    splashGrid(skins),
  ];
}

function favoritesView() {
  const skins = favoriteSkins();

  const head = sectionHead({
    eyebrow: 'Yours',
    title: 'Favourites',
    tally: plural(skins.length, 'piece', 'pieces'),
  });

  if (skins.length === 0) {
    return [
      head,
      emptyState(
        'No favourites',
        'Open splash art and press F. Use favourites as a rotation source in Wallpaper.'
      ),
    ];
  }

  return [head, splashGrid(skins)];
}

function searchView(query) {
  const { champions, skins } = search(query);
  const total = champions.length + skins.length;

  const head = sectionHead({
    eyebrow: 'Search',
    title: query,
    tally: total ? plural(total, 'match', 'matches') : 'No matches',
  });

  if (total === 0) {
    return [head, emptyState('No matches', `Nothing in the catalogue matches “${query}”.`)];
  }

  const nodes = [head];

  if (champions.length) {
    const grid = el('div', { class: 'grid grid--champions' });
    champions.forEach((c) => grid.append(championCard(c)));
    nodes.push(el('p', { class: 'settings__legend', text: plural(champions.length, 'champion') }), grid);
  }

  if (skins.length) {
    nodes.push(
      el('p', {
        class: 'settings__legend',
        style: { marginTop: '32px' },
        text: plural(skins.length, 'piece of splash art', 'pieces of splash art'),
      }),
      splashGrid(skins)
    );
  }

  return nodes;
}

// ---------------------------------------------------------------------- router

/**
 * Renders a route into `container`.
 * @param {{name: string, id?: string, query?: string}} route
 * @param {HTMLElement} container
 * @returns {boolean} whether this module handled the route
 */
export function renderView(route, container) {
  let nodes;

  switch (route.name) {
    case 'champions': nodes = championsView(); break;
    case 'champion': nodes = championView(route.id); break;
    case 'skinlines': nodes = skinLinesView(); break;
    case 'skinline': nodes = skinLineView(route.id); break;
    case 'universes': nodes = universesView(); break;
    case 'universe': nodes = universeView(route.id); break;
    case 'all': nodes = allView(); break;
    case 'favorites': nodes = favoritesView(); break;
    case 'search': nodes = searchView(route.query || ''); break;
    default: return false;
  }

  clear(container);
  container.scrollTop = 0;
  nodes.filter(Boolean).forEach((node) => container.append(node));

  const heading = container.querySelector('.head__title')?.textContent;
  document.title = heading ? `${heading} | League Redisplayed` : 'League Redisplayed';
  return true;
}
