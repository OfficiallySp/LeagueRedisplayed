/** Fullscreen viewer. */
import { el, clear, setBackdrop, toast } from './ui.js';
import {
  state, artUrl, applyWallpaper, toggleFavorite, saveImage, revealImage, subscribe,
} from './state.js';

const host = () => document.getElementById('viewer');

/** @type {object[]} */
let collection = [];
let cursor = 0;
let lastFocused = null;
let unsubscribe = null;

const go = (hash) => { window.location.hash = hash; };

export function isOpen() {
  return !host().hidden;
}

/**
 * Opens the viewer on `collection[index]`.
 * @param {object[]} items
 * @param {number} index
 */
export function openViewer(items, index) {
  if (!items?.length) return;
  collection = items;
  cursor = Math.min(Math.max(index, 0), items.length - 1);
  lastFocused = document.activeElement;

  const node = host();
  node.hidden = false;
  document.addEventListener('keydown', onKeydown, true);
  unsubscribe = subscribe((reason) => {
    if (reason === 'favorites' || reason === 'applied' || reason === 'applying') render();
  });

  render();
}

export function closeViewer() {
  const node = host();
  if (node.hidden) return;

  node.hidden = true;
  clear(node);
  document.removeEventListener('keydown', onKeydown, true);
  unsubscribe?.();
  unsubscribe = null;
  collection = [];

  if (lastFocused?.isConnected) lastFocused.focus();
  lastFocused = null;
}

function step(delta) {
  if (collection.length < 2) return;
  cursor = (cursor + delta + collection.length) % collection.length;
  render();
}

function onKeydown(event) {
  if (event.defaultPrevented) return;

  switch (event.key) {
    case 'Escape':
      event.preventDefault();
      closeViewer();
      break;
    case 'ArrowLeft':
      event.preventDefault();
      step(-1);
      break;
    case 'ArrowRight':
      event.preventDefault();
      step(1);
      break;
    case 'Enter':
      // Let the focused button handle its own activation.
      if (event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      applyWallpaper(collection[cursor].id);
      break;
    case 'f':
    case 'F':
      event.preventDefault();
      toggleFavorite(collection[cursor].id);
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------- render

function render() {
  const node = host();
  const skin = collection[cursor];
  if (!skin) {
    closeViewer();
    return;
  }

  const preferred = state.settings?.variant || 'uncentered';
  const url = artUrl(skin, preferred);
  setBackdrop(artUrl(skin, 'centered'));

  const dimensions = el('span', { class: 'tag', text: 'Loading' });

  const art = el('img', {
    class: 'viewer__art',
    src: url,
    alt: `${skin.championName} · ${skin.name}`,
    draggable: false,
    onLoad: (event) => {
      const img = event.currentTarget;
      img.classList.add('is-loaded');
      dimensions.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
    },
    onError: () => {
      dimensions.textContent = 'Unavailable';
      toast('Download failed.', 'error');
    },
  });

  const stage = el('div', {
    class: 'viewer__stage',
    onClick: (event) => {
      if (event.target === event.currentTarget) closeViewer();
    },
  }, [
    art,
    el('button', {
      class: 'viewer__step viewer__step--prev',
      type: 'button',
      text: '‹',
      'aria-label': 'Previous artwork',
      disabled: collection.length < 2,
      onClick: () => step(-1),
    }),
    el('button', {
      class: 'viewer__step viewer__step--next',
      type: 'button',
      text: '›',
      'aria-label': 'Next artwork',
      disabled: collection.length < 2,
      onClick: () => step(1),
    }),
    el('button', {
      class: 'viewer__close',
      type: 'button',
      text: '✕',
      'aria-label': 'Close viewer',
      onClick: closeViewer,
    }),
  ]);

  clear(node);
  node.append(stage, panel(skin, dimensions));

  node.querySelector('.btn--primary')?.focus();
}

function panel(skin, dimensions) {
  const isFavorite = state.favorites.has(skin.id);
  const isCurrent = state.currentSkinId === skin.id;

  const tags = el('div', { class: 'panel__tags' }, [
    skin.rarity && el('span', { class: 'tag tag--rarity', text: skin.rarity }),
    skin.legacy && el('span', { class: 'tag', text: 'Legacy' }),
    el('button', {
      class: 'tag tag--link',
      type: 'button',
      text: skin.championName,
      onClick: () => { closeViewer(); go(`#/champion/${skin.championId}`); },
    }),
    dimensions,
  ]);

  for (const lineId of skin.lines) {
    const line = state.lineById.get(lineId);
    if (!line) continue;
    tags.append(el('button', {
      class: 'tag tag--link',
      type: 'button',
      text: line.name,
      onClick: () => { closeViewer(); go(`#/skinline/${lineId}`); },
    }));
  }

  const position = collection.length > 1
    ? `${skin.championName} · ${cursor + 1} of ${collection.length}`
    : skin.championName;

  return el('div', { class: 'panel' }, [
    el('div', { class: 'panel__id' }, [
      el('p', { class: 'panel__champ', text: position }),
      el('h2', { class: 'panel__name', text: skin.name }),
      tags,
      skin.description && el('p', { class: 'panel__lore', text: skin.description }),
    ]),

    el('div', { class: 'panel__actions' }, [
      el('button', {
        class: 'btn btn--primary',
        type: 'button',
        disabled: state.applying,
        onClick: () => applyWallpaper(skin.id),
      }, [
        el('span', { class: 'btn__mark', 'aria-hidden': 'true' }),
        el('span', {
          text: state.applying ? 'Applying' : isCurrent ? 'Current wallpaper' : 'Set as wallpaper',
        }),
      ]),

      el('button', {
        class: `btn${isFavorite ? ' btn--on' : ''}`,
        type: 'button',
        text: isFavorite ? 'Favourited' : 'Favourite',
        onClick: () => toggleFavorite(skin.id),
      }),

      el('button', {
        class: 'btn',
        type: 'button',
        text: 'Save a copy',
        onClick: () => saveImage(skin.id),
      }),

      el('button', {
        class: 'btn',
        type: 'button',
        text: 'Show in folder',
        title: 'Open the cached image in your file manager',
        onClick: () => revealImage(skin.id),
      }),
    ]),
  ]);
}
