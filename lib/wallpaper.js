'use strict';
/** Per-platform wallpaper setting. Caller passes a file on disk. */
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');

const FIT_MODES = ['fill', 'fit', 'stretch', 'center', 'span'];

/** Which fit modes each platform can honour. */
function supportedFitModes(platform = process.platform) {
  if (platform === 'win32') return FIT_MODES;
  if (platform === 'linux') return FIT_MODES;
  return []; // macOS exposes no scaling control we can drive reliably
}

function run(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 20000, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.message = `${file} failed: ${(stderr || stdout || err.message).toString().trim()}`;
        reject(err);
      } else {
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      }
    });
  });
}

// ------------------------------------------------------------------- Windows

/** WallpaperStyle registry values, per the shell's documented set. */
const WIN_STYLE = {
  center: { style: '0', tile: '0' },
  stretch: { style: '2', tile: '0' },
  fit: { style: '6', tile: '0' },
  fill: { style: '10', tile: '0' },
  span: { style: '22', tile: '0' },
};

const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function setWindows(imagePath, fit) {
  const { style, tile } = WIN_STYLE[fit] || WIN_STYLE.fill;

  // Fit mode lives in the registry; SystemParametersInfo then makes the shell
  // re-read it and repaint. Setting only one of the two does nothing visible.
  const script = `
$ErrorActionPreference = 'Stop'
Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name WallpaperStyle -Value ${psQuote(style)}
Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name TileWallpaper -Value ${psQuote(tile)}
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class LRWallpaper {
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern int SystemParametersInfoW(int uAction, int uParam, string lpvParam, int fuWinIni);
  // SPI_SETDESKWALLPAPER = 20, SPIF_UPDATEINIFILE | SPIF_SENDCHANGE = 3
  public static int Apply(string p) { return SystemParametersInfoW(20, 0, p, 3); }
}
'@
if ([LRWallpaper]::Apply(${psQuote(imagePath)}) -eq 0) {
  throw 'SystemParametersInfo rejected the image'
}
`;

  // -EncodedCommand sidesteps both quoting and any ExecutionPolicy that would
  // block running this as a .ps1 file.
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]);
  return 'SystemParametersInfo';
}

// --------------------------------------------------------------------- macOS

async function setMacOS(imagePath) {
  const escaped = imagePath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  await run('osascript', [
    '-e',
    `tell application "System Events" to tell every desktop to set picture to "${escaped}"`,
  ]);
  return 'System Events';
}

// --------------------------------------------------------------------- Linux

/** GNOME's picture-options vocabulary for our fit modes. */
const GNOME_OPTION = {
  fill: 'zoom',
  fit: 'scaled',
  stretch: 'stretched',
  center: 'centered',
  span: 'spanned',
};

const FEH_FLAG = {
  fill: '--bg-fill',
  fit: '--bg-max',
  stretch: '--bg-scale',
  center: '--bg-center',
  span: '--bg-fill',
};

async function setLinux(imagePath, fit) {
  const uri = `file://${encodeURI(imagePath).replace(/#/g, '%23')}`;
  const errors = [];

  // GNOME, Cinnamon, MATE and Budgie all expose a gsettings schema.
  const schemas = [
    ['org.gnome.desktop.background', ['picture-uri', 'picture-uri-dark']],
    ['org.cinnamon.desktop.background', ['picture-uri']],
    ['org.mate.background', ['picture-filename']],
  ];

  for (const [schema, keys] of schemas) {
    try {
      for (const key of keys) {
        const value = key === 'picture-filename' ? imagePath : uri;
        await run('gsettings', ['set', schema, key, value]);
      }
      const option = GNOME_OPTION[fit] || 'zoom';
      await run('gsettings', ['set', schema, 'picture-options', option]).catch(() => {});
      return `gsettings (${schema})`;
    } catch (err) {
      errors.push(err.message);
    }
  }

  // KDE Plasma has no CLI equivalent; drive its scripting bridge instead.
  try {
    const plasmaScript = `
var all = desktops();
for (var i = 0; i < all.length; i++) {
  all[i].wallpaperPlugin = 'org.kde.image';
  all[i].currentConfigGroup = ['Wallpaper', 'org.kde.image', 'General'];
  all[i].writeConfig('Image', ${JSON.stringify(uri)});
}`.trim();
    await run('qdbus', [
      'org.kde.plasmashell', '/PlasmaShell',
      'org.kde.PlasmaShell.evaluateScript', plasmaScript,
    ]);
    return 'plasmashell';
  } catch (err) {
    errors.push(err.message);
  }

  // Bare window managers.
  for (const [cmd, args] of [
    ['feh', [FEH_FLAG[fit] || '--bg-fill', imagePath]],
    ['xwallpaper', [fit === 'stretch' ? '--stretch' : '--zoom', imagePath]],
    ['nitrogen', ['--set-zoom-fill', imagePath]],
  ]) {
    try {
      await run(cmd, args);
      return cmd;
    } catch (err) {
      errors.push(err.message);
    }
  }

  throw new Error(
    `No supported desktop wallpaper mechanism found. Install feh or xwallpaper, ` +
      `or file an issue naming your desktop. Attempts: ${errors.slice(0, 3).join(' | ')}`
  );
}

// ----------------------------------------------------------------- public API

/**
 * Applies `imagePath` as the desktop wallpaper.
 * @param {string} imagePath absolute path to an existing image
 * @param {string} [fit] one of FIT_MODES
 * @returns {Promise<{method: string, fit: string}>}
 */
async function set(imagePath, fit = 'fill') {
  if (!imagePath || !path.isAbsolute(imagePath)) {
    throw new Error(`Wallpaper needs an absolute path, got: ${imagePath}`);
  }
  const mode = FIT_MODES.includes(fit) ? fit : 'fill';

  let method;
  switch (process.platform) {
    case 'win32':
      method = await setWindows(imagePath, mode);
      break;
    case 'darwin':
      method = await setMacOS(imagePath);
      break;
    case 'linux':
      method = await setLinux(imagePath, mode);
      break;
    default:
      throw new Error(`Setting a wallpaper is not supported on ${os.platform()}`);
  }
  return { method, fit: mode };
}

module.exports = { set, FIT_MODES, supportedFitModes };
