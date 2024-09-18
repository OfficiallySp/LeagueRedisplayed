# League Redisplayed

Desktop app for browsing League of Legends splash art and setting it as your
wallpaper. Browse by champion, skin line, or universe, pick a crop, apply in one
click, and rotate on a schedule if you want it to change on its own.

Open reimplementation of Riot's discontinued League Displays.

![Browsing champions](docs/champions.png)

## Features

- 2,100+ splash artworks across 173 champions, 224 skin lines (Star Guardian,
  PROJECT, Spirit Blossom, every Worlds winner since 2011), and 121 universes.
- Set any artwork as wallpaper on Windows, macOS, or Linux. Pick crop and fit.
- Rotate on a schedule from favourites, one champion, one skin line, or
  everything.
- Favourite art and use that list as the rotation source.
- Save a copy of any artwork, or open the cached file directly.
- Offline after the first run. Art caches to disk as you browse.
- Tray icon keeps rotation running after you close the window.

Skin lines and universes show up as collections. Each tile uses art from a
member skin:

![Skin lines](docs/skinlines.png)

The viewer shows the full splash and what you can do with it:

![The viewer](docs/viewer.png)

## Running it

Requires [Node.js](https://nodejs.org/) 18 or newer.

```bash
npm install
npm start
```

If `npm install` skips Electron's binary download because of an install-script
policy, run `node node_modules/electron/install.js`.

### Building installers

```bash
npm run build          # current platform
npm run build:win      # NSIS installer
npm run build:mac      # dmg
npm run build:linux    # AppImage
```

Installers land in `dist/`. Icons come from `scripts/gen-icons.js`, which
`npm run build` runs automatically. No binary assets to keep in sync by hand.

## Where the art comes from

Champion, skin, skin-line, and universe data is Riot's game data, served by
[Community Dragon](https://communitydragon.org/). The patch number in the
sidebar comes from Data Dragon so you can see whether the catalogue is current.
No API key.

The catalogue is flattened to the fields the app renders and cached for 12
hours. Images cache individually and stay on disk. After a patch, use **Wallpaper
› Check for new art** to pull in new skins.

Riot publishes each splash in more than one framing. You pick which one gets
applied:

| Crop | Size | Notes |
| --- | --- | --- |
| Full splash | 1215 × 717 | Wide splash. Default. |
| Centered | 1280 × 720 | True 16:9 re-crop. Fills most monitors without cropping. |
| Load screen | 308 × 560 | Tall in-game loading portrait. |

Grid thumbnails use the centered crop. It is smaller and frames the champion
better at tile size.

These are the largest sizes Riot publishes. On 1440p or 4K the art gets scaled
up, and no wallpaper app can do better from this source. *Centered* plus *Fill
the screen* usually looks cleanest.

## Wallpaper setting

No native dependencies. Each platform uses what its desktop actually listens to:

| Platform | Mechanism | Fit modes |
| --- | --- | --- |
| Windows | `SystemParametersInfo` via PowerShell, plus the `WallpaperStyle` registry value | fill, fit, stretch, centre, span |
| macOS | System Events (`osascript`) | Handled by macOS itself |
| Linux | `gsettings` (GNOME/Cinnamon/MATE), then Plasma's scripting bridge, then `feh` / `xwallpaper` / `nitrogen` | fill, fit, stretch, centre, span |

All of these take a file path, not image bytes. Applying wallpaper downloads the
art into the cache first and points the OS at that file. If you clear the cache
while a cached image is your wallpaper, the desktop goes blank until you set
another.

## Keyboard

| Key | Action |
| --- | --- |
| `Ctrl`/`Cmd` + `F` | Focus search |
| `Esc` | Close the viewer, or clear search |
| `←` `→` | Previous / next artwork in the viewer |
| `Enter` | Set the open artwork as wallpaper |
| `F` | Favourite the open artwork |
| `Ctrl`/`Cmd` + `R` | Next wallpaper in the rotation |

## Project layout

No build step and no runtime dependencies. The renderer is plain ES modules.

```
main.js              Main process: window, tray, IPC, lr-img:// protocol
preload.js           Renderer↔main bridge (contextBridge)
lib/
  catalog.js         Flattens Community Dragon feeds into one catalogue
  cache.js           Disk cache for catalogue and images
  wallpaper.js       Per-platform wallpaper setting
  rotation.js        Rotation schedule
  store.js           Settings and favourites (atomic JSON writes)
src/
  index.html         App shell
  css/app.css        All styling
  js/
    app.js           Bootstrap, hash router, sidebar
    state.js         Renderer state and actions
    views.js         Grid views
    viewer.js        Fullscreen viewer
    settings.js      Wallpaper view
    ui.js            DOM helpers
scripts/gen-icons.js Draws app and tray icons as PNGs
```

The renderer runs with `contextIsolation` on, `nodeIntegration` off, `sandbox`
on, and a CSP that blocks inline script and style. No filesystem or network
access from the renderer. Images come over a custom `lr-img://` protocol that
the main process serves from the disk cache. Everything else goes through the
named methods in `preload.js`.

Settings live in `config.json` and the cache in `cache/`, both under Electron's
`userData` directory (`%APPDATA%/leagueredisplayed` on Windows,
`~/Library/Application Support/leagueredisplayed` on macOS,
`~/.config/leagueredisplayed` on Linux).

## Licence

GPL-3.0. See [LICENSE](LICENSE).

League of Legends and all associated art and data are property of Riot Games.
Unofficial, unaffiliated with Riot Games. Redistributes no artwork. Fetches art
from Riot's CDN at runtime.
