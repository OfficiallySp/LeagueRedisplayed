/** DOM helpers. Builds real nodes; no HTML strings (CSP). */

/**
 * Creates an element.
 * @param {string} tag
 * @param {object} [props] `class`, `text`, `dataset`, `on<Event>` handlers,
 *   or any DOM property / attribute name
 * @param {Array<Node|string>} [children]
 */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  const entries = Object.entries(props);

  // Listeners go on first. Assigning `src` can fire `load` immediately for an
  // already-cached image, so a handler attached afterwards would miss it.
  for (const [key, value] of entries) {
    if (typeof value === 'function' && key.startsWith('on')) {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    }
  }

  for (const [key, value] of entries) {
    if (value == null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style') Object.assign(node.style, value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }

  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child);
  }
  return node;
}

/** Empties a node without the innerHTML round-trip. */
export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function debounce(fn, ms = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function plural(n, one, many = `${one}s`) {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export function fmtBytes(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

/** "in 42 min" / "in 2 h 10 min" for the rotation countdown. */
export function fmtCountdown(ms) {
  if (ms == null) return '';
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 1) return 'under a minute';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// ---------------------------------------------------------------------- toast

const toastHost = () => document.getElementById('toasts');

/**
 * Shows a transient message.
 * @param {string} message
 * @param {'info'|'error'} [kind]
 */
export function toast(message, kind = 'info') {
  const host = toastHost();
  if (!host) return;

  const node = el('div', { class: `toast${kind === 'error' ? ' toast--error' : ''}`, role: 'status' }, [
    el('span', { text: message }),
  ]);
  host.append(node);

  const life = kind === 'error' ? 6500 : 3200;
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 300);
  }, life);
}

// ------------------------------------------------------------------- backdrop

let backdropSlot = 0;
let backdropUrl = null;

/** Cross-fades the backdrop to `url`. */
export function setBackdrop(url) {
  if (url === backdropUrl) return;
  backdropUrl = url;

  const layers = document.querySelectorAll('.backdrop__layer');
  if (layers.length < 2) return;

  if (!url) {
    layers.forEach((l) => l.classList.remove('is-visible'));
    return;
  }

  const next = layers[backdropSlot % 2];
  const current = layers[(backdropSlot + 1) % 2];

  const probe = new Image();
  probe.decoding = 'async';
  probe.onload = () => {
    if (backdropUrl !== url) return;
    next.style.backgroundImage = `url("${url}")`;
    next.classList.add('is-visible');
    current.classList.remove('is-visible');
    backdropSlot += 1;
  };
  probe.src = url;
}

// ------------------------------------------------------- lazy background fill

/** Fills `node`'s background-image once it scrolls into view. */
const bgObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const node = entry.target;
      bgObserver.unobserve(node);
      const url = node.dataset.bg;
      if (!url) continue;
      const probe = new Image();
      probe.onload = () => {
        node.style.backgroundImage = `url("${url}")`;
        node.classList.add('is-loaded');
      };
      probe.src = url;
    }
  },
  { rootMargin: '300px' }
);

export function lazyBackground(node, url) {
  node.dataset.bg = url;
  bgObserver.observe(node);
  return node;
}

/** An <img> that fades in when decoded. Native lazy loading does the deferral. */
export function lazyImage(src, alt, className = 'card__img') {
  return el('img', {
    class: className,
    src,
    alt,
    loading: 'lazy',
    decoding: 'async',
    draggable: false,
    onLoad: (event) => event.currentTarget.classList.add('is-loaded'),
    onError: (event) => {
      event.currentTarget.classList.add('is-loaded');
      event.currentTarget.style.opacity = '0.25';
    },
  });
}

// ------------------------------------------------------- progressive grid fill

/**
 * Appends grid items in chunks as you scroll.
 *
 * @param {HTMLElement} container
 * @param {Array} items
 * @param {(item: any, index: number) => Node} render
 * @param {number} [chunk]
 */
export function progressiveFill(container, items, render, chunk = 48) {
  let cursor = 0;

  const sentinel = el('div', { class: 'sentinel' });

  const pump = () => {
    const slice = items.slice(cursor, cursor + chunk);
    if (slice.length === 0) {
      observer.disconnect();
      sentinel.remove();
      return;
    }
    const frag = document.createDocumentFragment();
    slice.forEach((item, i) => frag.append(render(item, cursor + i)));
    container.insertBefore(frag, sentinel);
    cursor += slice.length;
    if (cursor >= items.length) {
      observer.disconnect();
      sentinel.remove();
    }
  };

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) pump();
    },
    { rootMargin: '600px' }
  );

  container.append(sentinel);
  pump();
  observer.observe(sentinel);

  return () => observer.disconnect();
}

// -------------------------------------------------------------- section head

/**
 * Builds a view header: eyebrow, title, hairline with the item tally, and
 * optional lore and back link.
 */
export function sectionHead({ eyebrow, title, tally, lore, onBack, backLabel = 'Back' }) {
  return el('header', { class: 'head' }, [
    onBack && el('button', { class: 'head__back', type: 'button', text: backLabel, onClick: onBack }),
    eyebrow && el('p', { class: 'head__eyebrow', text: eyebrow }),
    el('h1', { class: 'head__title', text: title }),
    el('div', { class: 'head__rule' }, [tally && el('span', { class: 'head__tally', text: tally })]),
    lore && el('p', { class: 'head__lore', text: lore }),
  ]);
}

export function emptyState(title, text) {
  return el('div', { class: 'empty' }, [
    el('span', { class: 'empty__mark', 'aria-hidden': 'true' }),
    el('p', { class: 'empty__title', text: title }),
    el('p', { class: 'empty__text', text }),
  ]);
}

export function loadingState(text = 'Loading') {
  return el('div', { class: 'loading' }, [
    el('span', { class: 'loading__diamond', 'aria-hidden': 'true' }),
    el('p', { class: 'loading__text', text }),
  ]);
}
