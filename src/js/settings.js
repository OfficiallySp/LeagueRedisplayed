/** Wallpaper settings view. */
import { el, clear, sectionHead, fmtBytes, fmtCountdown, plural, toast } from './ui.js';
import { state, patchSettings, nextWallpaper, rotationSourceLabel, refreshCatalog } from './state.js';

const lr = window.lr;

/** Rotation intervals worth offering, in minutes. */
const INTERVALS = [5, 10, 15, 30, 60, 120, 240, 480, 720, 1440];

const VARIANTS = [
  { value: 'uncentered', label: 'Full splash, 1215 × 717' },
  { value: 'centered', label: 'Centered splash, 1280 × 720' },
  { value: 'loadscreen', label: 'Load screen, tall crop' },
];

const FIT_LABELS = {
  fill: 'Fill the screen (crop to fit)',
  fit: 'Fit inside the screen',
  stretch: 'Stretch to the screen',
  center: 'Centre at original size',
  span: 'Span across all monitors',
};

function fmtInterval(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h = minutes / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

// -------------------------------------------------------------------- controls

function row(label, hint, control) {
  return el('div', { class: 'row' }, [
    el('div', { class: 'row__text' }, [
      el('span', { class: 'row__label', text: label }),
      hint && el('span', { class: 'row__hint', text: hint }),
    ]),
    el('div', { class: 'row__control' }, [control]),
  ]);
}

function toggle(checked, onChange, label) {
  return el('button', {
    class: 'switch',
    type: 'button',
    role: 'switch',
    'aria-checked': String(Boolean(checked)),
    'aria-label': label,
    onClick: (event) => onChange(event.currentTarget.getAttribute('aria-checked') !== 'true'),
  });
}

function select(options, value, onChange, label) {
  const node = el('select', {
    class: 'select',
    'aria-label': label,
    onChange: (event) => onChange(event.currentTarget.value),
  });

  for (const option of options) {
    if (option.group) {
      const group = el('optgroup', { label: option.group });
      for (const item of option.items) {
        group.append(el('option', { value: item.value, text: item.label, selected: item.value === value }));
      }
      node.append(group);
    } else {
      node.append(el('option', { value: option.value, text: option.label, selected: option.value === value }));
    }
  }

  node.value = value;
  return node;
}

/** Steps through a fixed list of values. */
function stepper(values, value, format, onChange) {
  const index = Math.max(0, values.indexOf(value));
  const label = el('span', { class: 'stepper__value', text: format(values[index]) });

  return el('div', { class: 'stepper' }, [
    el('button', {
      class: 'stepper__btn',
      type: 'button',
      text: '−',
      'aria-label': 'Shorter interval',
      disabled: index === 0,
      onClick: () => onChange(values[index - 1]),
    }),
    label,
    el('button', {
      class: 'stepper__btn',
      type: 'button',
      text: '+',
      'aria-label': 'Longer interval',
      disabled: index === values.length - 1,
      onClick: () => onChange(values[index + 1]),
    }),
  ]);
}

function group(legend, rows) {
  return el('section', { class: 'settings__group' }, [
    el('p', { class: 'settings__legend', text: legend }),
    ...rows.filter(Boolean),
  ]);
}

// ----------------------------------------------------------------------- view

function sourceOptions() {
  const favorites = state.favorites.size;
  return [
    { value: 'favorites', label: `Favourites (${favorites})` },
    { value: 'all', label: `All splash art (${state.catalog.skins.length})` },
    {
      group: 'One champion',
      items: state.catalog.champions.map((c) => ({ value: `champion:${c.id}`, label: c.name })),
    },
    {
      group: 'One skin line',
      items: [...state.catalog.skinLines]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((l) => ({ value: `skinline:${l.id}`, label: l.name })),
    },
  ];
}

export function renderSettings(container) {
  const settings = state.settings;
  const rotation = settings.rotation;
  const fitModes = state.info?.fitModes || [];

  const nodes = [
    sectionHead({
      eyebrow: 'Yours',
      title: 'Wallpaper',
      tally: state.catalog ? plural(state.catalog.skins.length, 'piece', 'pieces') + ' available' : '',
    }),
  ];

  const settingsPane = el('div', { class: 'settings' });

  // ---------------------------------------------------------------- artwork
  settingsPane.append(group('Artwork', [
    row(
      'Crop',
      'Centered is 16:9 and fits most monitors without cropping.',
      select(VARIANTS, settings.variant, (variant) => patchSettings({ variant }), 'Artwork crop')
    ),

    fitModes.length
      ? row(
          'Fit',
          'Riot max width is 1280 px. Larger displays scale it up.',
          select(
            fitModes.map((mode) => ({ value: mode, label: FIT_LABELS[mode] || mode })),
            settings.fit,
            (fit) => patchSettings({ fit }),
            'Wallpaper fit'
          )
        )
      : row(
          'Fit',
          'macOS handles scaling. Set it in System Settings › Wallpaper.',
          el('span', { class: 'row__hint', text: 'Handled by macOS' })
        ),
  ]));

  // --------------------------------------------------------------- rotation
  const countdown = rotation.enabled && rotation.nextRunAt
    ? `Next change in ${fmtCountdown(rotation.nextRunAt - Date.now())}.`
    : 'Off.';

  settingsPane.append(group('Rotation', [
    row(
      'Enable rotation',
      countdown,
      toggle(rotation.enabled, (enabled) => patchSettings({ rotation: { enabled } }), 'Enable rotation')
    ),

    row(
      'Change every',
      null,
      stepper(
        INTERVALS,
        rotation.intervalMinutes,
        fmtInterval,
        (intervalMinutes) => patchSettings({ rotation: { intervalMinutes } })
      )
    ),

    row(
      'Draw from',
      `Currently ${rotationSourceLabel(rotation.source)}.`,
      select(sourceOptions(), rotation.source, (source) => patchSettings({ rotation: { source } }), 'Rotation source')
    ),

    row(
      'Shuffle',
      'Off plays each collection in order.',
      toggle(rotation.shuffle, (shuffle) => patchSettings({ rotation: { shuffle } }), 'Shuffle')
    ),

    row(
      'Apply next now',
      'Apply the next image from the source above.',
      el('button', {
        class: 'btn',
        type: 'button',
        text: state.applying ? 'Applying' : 'Next wallpaper',
        disabled: state.applying,
        onClick: () => nextWallpaper(),
      })
    ),
  ]));

  // -------------------------------------------------------------------- app
  settingsPane.append(group('App', [
    row(
      'Keep running when I close the window',
      'Stays in the system tray. Rotation needs the app running.',
      toggle(settings.closeToTray, (closeToTray) => patchSettings({ closeToTray }), 'Keep running when closed')
    ),

    row(
      'Start with my computer',
      'Launches hidden in the tray.',
      toggle(settings.launchAtLogin, (launchAtLogin) => patchSettings({ launchAtLogin }), 'Start with my computer')
    ),
  ]));

  // ---------------------------------------------------------------- storage
  const cacheValue = el('span', { class: 'row__hint', text: 'Measuring…' });

  lr.cache.stats()
    .then(({ bytes, files }) => {
      cacheValue.textContent = `${fmtBytes(bytes)} across ${plural(files, 'file')}`;
    })
    .catch(() => { cacheValue.textContent = 'Unavailable'; });

  settingsPane.append(group('Storage', [
    row('Downloaded art', 'Cached as you browse. Works offline after the first run.', cacheValue),

    row(
      'Clear the cache',
      'Deletes cached files. They download again when browsed.',
      el('button', {
        class: 'btn',
        type: 'button',
        text: 'Clear cache',
        onClick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          button.textContent = 'Clearing';
          try {
            const { bytes } = await lr.cache.clear();
            cacheValue.textContent = `${fmtBytes(bytes)} across 0 files`;
            toast('Cache cleared');
            await refreshCatalog();
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            button.disabled = false;
            button.textContent = 'Clear cache';
          }
        },
      })
    ),

    row(
      'Art catalogue',
      state.catalog?.patch
        ? `Built from patch ${state.catalog.patch} data.`
        : 'Champion and skin data from Community Dragon.',
      el('button', {
        class: 'btn',
        type: 'button',
        text: 'Check for new art',
        onClick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          button.textContent = 'Checking';
          try {
            await refreshCatalog();
            toast('Catalogue is up to date');
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            button.disabled = false;
            button.textContent = 'Check for new art';
          }
        },
      })
    ),
  ]));

  nodes.push(settingsPane);

  clear(container);
  container.scrollTop = 0;
  nodes.forEach((node) => container.append(node));
  document.title = 'Wallpaper | League Redisplayed';
}
