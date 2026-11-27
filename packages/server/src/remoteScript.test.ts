import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  REMOTE_SCRIPT_MARKER,
  ensureRemoteScript,
  findBundledRemoteScript,
  isLocalHost,
} from './remoteScript.js';

describe('ensureRemoteScript', () => {
  let home: string;
  let bundle: string;
  let target: string;

  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), 'unableset-rs-'));
    home = join(root, 'home');
    bundle = join(root, 'bundle', 'AbletonOSC');
    mkdirSync(join(bundle, 'abletonosc'), { recursive: true });
    writeFileSync(join(bundle, '__init__.py'), '# script');
    writeFileSync(join(bundle, 'abletonosc', 'song.py'), '# song');
    writeFileSync(join(bundle, REMOTE_SCRIPT_MARKER), 'v2\n');
    mkdirSync(join(home, 'Music', 'Ableton', 'User Library'), { recursive: true });
    target = join(home, 'Music', 'Ableton', 'User Library', 'Remote Scripts', 'AbletonOSC');
  });

  const run = (oscHost = '127.0.0.1', platform: NodeJS.Platform = 'darwin') =>
    ensureRemoteScript({ oscHost, platform, home, bundleDir: bundle });

  it('installs into Remote Scripts when missing', () => {
    expect(run().status).toBe('installed');
    expect(existsSync(join(target, 'abletonosc', 'song.py'))).toBe(true);
    expect(run().status).toBe('up-to-date');
  });

  it('never touches a folder the user installed', () => {
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, '__init__.py'), '# own');
    expect(run().status).toBe('user-installed');
    expect(readFileSync(join(target, '__init__.py'), 'utf8')).toBe('# own');
  });

  it('replaces our own older copy', () => {
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, REMOTE_SCRIPT_MARKER), 'v1');
    writeFileSync(join(target, 'stale.py'), '# old');
    expect(run().status).toBe('updated');
    expect(existsSync(join(target, 'stale.py'))).toBe(false);
    expect(readFileSync(join(target, REMOTE_SCRIPT_MARKER), 'utf8').trim()).toBe('v2');
  });

  it('skips when Live runs elsewhere or the platform has no Live', () => {
    expect(run('192.168.1.20').status).toBe('skipped-remote-live');
    expect(run('127.0.0.1', 'linux').status).toBe('unsupported-platform');
  });

  it('uses the Windows User Library', () => {
    mkdirSync(join(home, 'Documents', 'Ableton', 'User Library'), { recursive: true });
    const result = run('localhost', 'win32');
    expect(result.status).toBe('installed');
    expect(result.target).toContain(join('Documents', 'Ableton'));
  });

  it('does not create a User Library that is not there', () => {
    const result = ensureRemoteScript({
      oscHost: '127.0.0.1',
      platform: 'darwin',
      home: join(home, 'nobody'),
      bundleDir: bundle,
    });
    expect(result.status).toBe('no-user-library');
  });
});

describe('bundled script', () => {
  it('ships AbletonOSC with a version marker', () => {
    const dir = findBundledRemoteScript();
    expect(dir).toBeDefined();
    expect(existsSync(join(dir!, 'abletonosc', 'song.py'))).toBe(true);
  });

  it('recognises local hosts', () => {
    expect(isLocalHost('127.0.0.1')).toBe(true);
    expect(isLocalHost('localhost')).toBe(true);
    expect(isLocalHost('10.0.0.2')).toBe(false);
  });
});
