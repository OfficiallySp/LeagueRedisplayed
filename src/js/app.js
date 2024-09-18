/** Bootstrap, hash routing, rail, search. */
import { el, clear, debounce, emptyState, loadingState, toast, fmtCountdown, setBackdrop } from './ui.js';
import { state, load, subscribe, adoptSettings, nextWallpaper, refreshCatalog } from './state.js';
import { renderView } from './views.js';
import { renderSettings } from './settings.js';
import { closeViewer, isOpen } from './viewer.js';

const lr = window.lr;

const content = document.getElementById('content');
const searchInput = document.getElementById('search');
const favCount = document.getElementById('favCount');
const rotationStatus = document.getElementById('rotationStatus');
const patchLabel = document.getElementById('patch');
const rotateButton = document.getElementById('rotateNow');

/** Which rail entry lights up for each route. */
const RAIL_FOR_ROUTE = {
  champions: 'champions',
  champion: 'champions',
  skinlines: 'skinlines',
  skinline: 'skinlines',
  universes: 'universes',
  universe: 'universes',
  all: 'all',
  favorites: 'favorites',
  settings: 'settings',
};

// --------------------------------------------------------------------- routing

function parseRoute() {
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (!raw) return { name: 'champions' };

  const [head, ...rest] = raw.split('/');
  if (head === 'search') {
    return { name: 'search', query: decodeURIComponent(rest.join('/')) };
  }
  return rest.length ? { name: head, id: rest[0] } : { name: head };
}

function renderRoute() {
  if (!state.catalog || !state.settings) return;

  const route = parseRoute();

  if (isOpen()) closeViewer();

  markRail(route.name);

  if (['champions', 'skinlines', 'universes', 'all', 'favorites', 'settings'].includes(route.name)) {
    setBackdrop(null);
  }

  if (route.name === 'settings') {
    renderSettings(content);
    return;
  }

  if (!renderView(route, content)) {
    window.location.hash = '#/champions';
    return;
  }

  if (route.name !== 'search' && searchInput.value) searchInput.value = '';
}

function markRail(routeName) {
  const target = RAIL_FOR_ROUTE[routeName] || null;
  for (const link of document.querySelectorAll('.rail__link')) {
    link.classList.toggle('is-active', link.dataset.route === target);
  }
}

// ------------------------------------------------------------------------ rail

function renderRail() {
  const count = state.favorites.size;
  favCount.textContent = count ? String(count) : '';

  if (state.catalog?.patch) patchLabel.textContent = `Patch ${state.catalog.patch}`;

  const rotation = state.settings?.rotation;
  if (!rotation) return;

  if (rotation.enabled && rotation.nextRunAt) {
    rotationStatus.textContent = `Next in ${fmtCountdown(rotation.nextRunAt - Date.now())}`;
    rotationStatus.classList.add('is-live');
  } else {
    rotationStatus.textContent = 'Rotation off';
    rotationStatus.classList.remove('is-live');
  }

  rotateButton.disabled = Boolean(state.applying);
  rotateButton.querySelector('span').textContent = state.applying ? 'Applying' : 'Next wallpaper';
}

// ------------------------------------------------------------------ search box

const runSearch = debounce((value) => {
  const query = value.trim();
  if (!query) {
    if (parseRoute().name === 'search') window.location.hash = '#/champions';
    return;
  }
  window.location.hash = `#/search/${encodeURIComponent(query)}`;
}, 220);

function wireChrome() {
  searchInput.addEventListener('input', (event) => runSearch(event.currentTarget.value));

  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.currentTarget.value = '';
      runSearch('');
      event.currentTarget.blur();
    }
  });

  rotateButton.addEventListener('click', () => nextWallpaper());

  for (const link of document.querySelectorAll('.rail__link')) {
    const name = link.textContent.trim().replace(/\s+\d+$/, '');
    link.dataset.initial = name.charAt(0);
    link.title = name;
  }

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });

  window.addEventListener('hashchange', renderRoute);
}

// --------------------------------------------------------- main-process events

function wireMainEvents() {
  lr.on('settings:changed', (settings) => adoptSettings(settings));

  lr.on('rotation:event', (event) => {
    if (event.type === 'applied') {
      state.currentSkinId = event.skinId;
      const route = parseRoute();
      if (route.name !== 'settings') renderRoute();
    }
    if (event.type === 'rotation-error') toast(event.message, 'error');
    lr.settings.get().then(adoptSettings).catch(() => {});
  });

  lr.on('catalog:invalidated', () => {
    refreshCatalog().then(renderRoute).catch((err) => toast(err.message, 'error'));
  });

  lr.on('toast', ({ kind, message }) => toast(message, kind));
}

// ------------------------------------------------------------------- lifecycle

function showLoadFailure(message) {
  clear(content);
  content.append(
    emptyState(
      'Could not load the art catalogue',
      `${message} Needs a one-time connection to Community Dragon to build the catalogue.`
    )
  );
  const retry = el('div', { style: { textAlign: 'center', marginTop: '20px' } }, [
    el('button', {
      class: 'btn',
      type: 'button',
      text: 'Try again',
      onClick: () => start(),
    }),
  ]);
  content.append(retry);
}

async function start() {
  clear(content);
  content.append(loadingState('Loading art catalogue'));

  try {
    await load();
  } catch (err) {
    showLoadFailure(err.message);
    return;
  }

  renderRail();
  renderRoute();
}

subscribe((reason) => {
  renderRail();
  if (reason === 'favorites' && parseRoute().name === 'favorites') renderRoute();
  if (reason === 'settings' && parseRoute().name === 'settings') renderRoute();
});

setInterval(renderRail, 30000);

wireChrome();
wireMainEvents();
start();
