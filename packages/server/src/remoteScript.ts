/**
 * Installs the bundled AbletonOSC Remote Script into Live's User Library, the
 * way AbleSet installs its own script: the user only has to pick
 * "AbletonOSC" once under Preferences → Link/Tempo/MIDI → Control Surface.
 *
 * Rules:
 * - Only when Live runs on this machine (OSC host is local).
 * - A folder without our marker was installed by the user — never touched.
 * - A folder with our marker is replaced when the bundled version differs.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REMOTE_SCRIPT_NAME = 'AbletonOSC';
/** Marker file inside the folder; holds the upstream commit we ship. */
export const REMOTE_SCRIPT_MARKER = 'UNABLESET_VERSION';

export type RemoteScriptStatus =
  | 'installed'
  | 'updated'
  | 'up-to-date'
  | 'user-installed'
  | 'skipped-remote-live'
  | 'unsupported-platform'
  | 'no-user-library'
  | 'bundle-missing'
  | 'error';

export interface RemoteScriptResult {
  status: RemoteScriptStatus;
  target?: string;
  message: string;
}

export interface EnsureRemoteScriptOptions {
  oscHost: string;
  platform?: NodeJS.Platform;
  home?: string;
  bundleDir?: string;
}

const here = dirname(fileURLToPath(import.meta.url));

export function findBundledRemoteScript(): string | undefined {
  const override = process.env.UNABLESET_REMOTE_SCRIPT_DIR;
  for (const candidate of [
    override,
    // dist/ and dist-bundle/ both sit next to remote-script/
    join(here, '..', 'remote-script', REMOTE_SCRIPT_NAME),
  ]) {
    if (candidate && existsSync(join(candidate, REMOTE_SCRIPT_MARKER))) return candidate;
  }
  return undefined;
}

/** Live's default User Library; undefined where Live does not run (Linux/Pi). */
export function userLibraryDir(platform: NodeJS.Platform, home: string): string | undefined {
  if (platform === 'darwin') return join(home, 'Music', 'Ableton', 'User Library');
  if (platform === 'win32') return join(home, 'Documents', 'Ableton', 'User Library');
  return undefined;
}

export function isLocalHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === 'localhost' || h === '::1' || h.startsWith('127.');
}

function readMarker(dir: string): string | undefined {
  try {
    return readFileSync(join(dir, REMOTE_SCRIPT_MARKER), 'utf8').trim();
  } catch {
    return undefined;
  }
}

const PICK_HINT =
  'Live neu starten und unter Einstellungen → Link/Tempo/MIDI → Control Surface „AbletonOSC“ wählen (einmalig).';

export function ensureRemoteScript(options: EnsureRemoteScriptOptions): RemoteScriptResult {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();

  if (!isLocalHost(options.oscHost)) {
    return {
      status: 'skipped-remote-live',
      message: `Live läuft auf ${options.oscHost} — AbletonOSC dort selbst installieren.`,
    };
  }
  const library = userLibraryDir(platform, home);
  if (!library) {
    return { status: 'unsupported-platform', message: 'Live läuft nicht auf diesem System.' };
  }
  const bundle = options.bundleDir ?? findBundledRemoteScript();
  if (!bundle) {
    return { status: 'bundle-missing', message: 'Mitgeliefertes AbletonOSC nicht gefunden.' };
  }
  if (!existsSync(library)) {
    return {
      status: 'no-user-library',
      message: `Lives User Library nicht gefunden (${library}). AbletonOSC bitte selbst nach „Remote Scripts“ kopieren.`,
    };
  }

  const target = join(library, 'Remote Scripts', REMOTE_SCRIPT_NAME);
  const bundled = readMarker(bundle);
  try {
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      cpSync(bundle, target, { recursive: true });
      return { status: 'installed', target, message: `AbletonOSC installiert. ${PICK_HINT}` };
    }
    const installed = readMarker(target);
    if (installed === undefined) {
      return {
        status: 'user-installed',
        target,
        message: 'AbletonOSC ist vorhanden (selbst installiert, wird nicht verändert).',
      };
    }
    if (installed === bundled) {
      return { status: 'up-to-date', target, message: 'AbletonOSC ist installiert und aktuell.' };
    }
    rmSync(target, { recursive: true, force: true });
    cpSync(bundle, target, { recursive: true });
    return {
      status: 'updated',
      target,
      message: 'AbletonOSC aktualisiert — wirksam nach dem nächsten Neustart von Live.',
    };
  } catch (error) {
    return {
      status: 'error',
      target,
      message: `AbletonOSC konnte nicht installiert werden: ${(error as Error).message}`,
    };
  }
}
