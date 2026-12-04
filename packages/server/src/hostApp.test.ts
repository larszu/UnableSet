/**
 * WebSocket-Roundtrip-Test: Snapshot bei Connect, Ping/Pong, Broadcast bei
 * Bridge-Events, Kommandos erreichen Bridge und Engine. Die Bridge ist hier
 * ein In-Memory-Fake (Mocks sind nur in Tests erlaubt).
 */

import { promises as fs } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  WS_PATH,
  parseServerMessage,
  serializeMessage,
  type ServerMessage,
} from '@unableset/shared';
import { createHostApp, isSameOriginUpgrade, type HostApp } from './hostApp.js';
import { FakeBridge } from './testUtil.js';

interface TestClient {
  socket: WebSocket;
  messages: ServerMessage[];
  next(predicate: (msg: ServerMessage) => boolean): Promise<ServerMessage>;
}

function connectClient(port: number): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`);
    const messages: ServerMessage[] = [];
    const waiters: {
      predicate: (msg: ServerMessage) => boolean;
      resolve: (m: ServerMessage) => void;
    }[] = [];

    socket.on('message', (data) => {
      const message = parseServerMessage(data.toString());
      if (!message) return;
      messages.push(message);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(message)) {
          const [waiter] = waiters.splice(i, 1);
          waiter.resolve(message);
        }
      }
    });
    socket.on('open', () =>
      resolve({
        socket,
        messages,
        next: (predicate) =>
          new Promise((resolveNext, rejectNext) => {
            const existing = messages.find(predicate);
            if (existing) return resolveNext(existing);
            const timer = setTimeout(
              () => rejectNext(new Error('Timeout auf ServerMessage')),
              3000,
            );
            waiters.push({
              predicate,
              resolve: (message) => {
                clearTimeout(timer);
                resolveNext(message);
              },
            });
          }),
      }),
    );
    socket.on('error', reject);
  });
}

describe('HostApp (WebSocket-Roundtrip)', () => {
  let app: HostApp | null = null;
  const clients: WebSocket[] = [];

  afterEach(async () => {
    for (const socket of clients) socket.close();
    clients.length = 0;
    await app?.close();
    app = null;
  });

  async function setup(): Promise<{ port: number; bridge: FakeBridge }> {
    const bridge = new FakeBridge();
    bridge.cuePoints = [
      { name: 'Intro', timeBeats: 0, index: 0 },
      { name: 'Outro', timeBeats: 64, index: 1 },
    ];
    app = createHostApp({ bridge, serverVersion: '0.1.0-test' });
    await app.ready;
    await new Promise<void>((resolve) => app!.httpServer.listen(0, resolve));
    const { port } = app.httpServer.address() as AddressInfo;
    return { port, bridge };
  }

  it('liefert direkt nach Connect einen vollen Snapshot', async () => {
    const { port } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);

    const snapshot = await client.next((m) => m.type === 'snapshot');
    if (snapshot.type !== 'snapshot') throw new Error('unreachable');
    expect(snapshot.state.serverVersion).toBe('0.1.0-test');
    expect(snapshot.state.transport.bpm).toBe(120);
    expect(snapshot.state.bridge.connected).toBe(true);
    expect(snapshot.state.engine.jumpMode).toBe('quantized');
    expect(snapshot.state.activeSetlistId).toBe('default');
  });

  it('lehnt WebSocket-Verbindungen fremder Web-Seiten ab (Origin-Check)', async () => {
    const { port } = await setup();
    const status = await new Promise<number>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`, { origin: 'http://evil.example' });
      socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      socket.on('open', () => {
        socket.close();
        reject(new Error('fremde Origin wurde akzeptiert'));
      });
      socket.on('error', () => {});
    });
    expect(status).toBe(401);

    const same = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`, { origin: `http://127.0.0.1:${port}` });
    clients.push(same);
    await new Promise<void>((resolve, reject) => {
      same.on('open', () => resolve());
      same.on('error', reject);
    });
  });

  it('isSameOriginUpgrade: ohne Origin ok, Host muss passen', () => {
    expect(isSameOriginUpgrade(undefined, 'host:4400')).toBe(true);
    expect(isSameOriginUpgrade('http://Host:4400', 'host:4400')).toBe(true);
    expect(isSameOriginUpgrade('http://unableset.local', 'unableset.local')).toBe(true);
    expect(isSameOriginUpgrade('http://evil.example', 'host:4400')).toBe(false);
    expect(isSameOriginUpgrade('http://host:5173', 'host:4400')).toBe(false);
    expect(isSameOriginUpgrade('null', 'host:4400')).toBe(false);
    expect(isSameOriginUpgrade('http://host:4400', undefined)).toBe(false);
  });

  it('beantwortet ping mit pong (Latenz-Messung)', async () => {
    const { port } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);

    client.socket.send(serializeMessage({ type: 'ping', id: 7, sentAt: 12345 }));
    const pong = await client.next((m) => m.type === 'pong');
    if (pong.type !== 'pong') throw new Error('unreachable');
    expect(pong.id).toBe(7);
    expect(pong.sentAt).toBe(12345);
  });

  it('broadcastet Bridge-Events an mehrere Clients ohne State-Divergenz', async () => {
    const { port, bridge } = await setup();
    const clientA = await connectClient(port);
    const clientB = await connectClient(port);
    const clientC = await connectClient(port);
    clients.push(clientA.socket, clientB.socket, clientC.socket);

    bridge.emit('songLength', 128);
    bridge.emit('cuePoints', bridge.cuePoints);
    bridge.transport = { isPlaying: true, positionBeats: 65, bpm: 98, timeSig: [4, 4] };
    bridge.emit('transport', bridge.getTransport());

    for (const client of [clientA, clientB, clientC]) {
      const songsMsg = await client.next((m) => m.type === 'songs');
      if (songsMsg.type !== 'songs') throw new Error('unreachable');
      expect(songsMsg.songs.map((s) => s.title)).toEqual(['Intro', 'Outro']);
      expect(songsMsg.songs[1].lengthBeats).toBe(64);

      const setlistsMsg = await client.next((m) => m.type === 'setlists');
      if (setlistsMsg.type !== 'setlists') throw new Error('unreachable');
      expect(setlistsMsg.setlists[0].entries).toHaveLength(2);

      const transportMsg = await client.next(
        (m) => m.type === 'transport' && m.transport.isPlaying,
      );
      if (transportMsg.type !== 'transport') throw new Error('unreachable');
      // Takte zählen ab Songanfang (Outro beginnt bei Beat 64)
      expect(transportMsg.transport.bar).toBe(1);
      expect(transportMsg.transport.beat).toBe(2);
      expect(transportMsg.transport.currentSongId).toBe(songsMsg.songs[1].id);
    }
  });

  it('leitet Transport-Kommandos an die Bridge weiter', async () => {
    const { port, bridge } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);

    client.socket.send(serializeMessage({ type: 'command', command: { action: 'play' } }));
    client.socket.send(serializeMessage({ type: 'refreshLocators' }));

    await client.next((m) => m.type === 'songs');
    expect(bridge.actions).toContain('play');
    expect(bridge.actions).toContain('refreshCuePoints');
  });

  it('Queue-Kommando cuet einen Song über die Engine', async () => {
    const { port, bridge } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);

    // Songs laden
    bridge.emit('songLength', 128);
    bridge.emit('cuePoints', bridge.cuePoints);
    await client.next((m) => m.type === 'songs');

    // Transport steht → Queue führt sofort aus
    client.socket.send(serializeMessage({ type: 'queue', songId: 'outro@64' }));
    await client.next(
      (m) => m.type === 'engine' && m.engine.currentEntryId === 'default-1-outro@64',
    );
    expect(bridge.actions).toContain('pos:64');
  });

  it('Tap bei stehendem Transport, dann Play: startet den getappten Song', async () => {
    const { port, bridge } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);

    bridge.emit('songLength', 128);
    bridge.emit('cuePoints', bridge.cuePoints);
    await client.next((m) => m.type === 'songs');

    // Gestoppt mitten im Intro
    bridge.transport = { ...bridge.transport, isPlaying: false, positionBeats: 10 };
    bridge.emit('transport', bridge.getTransport());

    client.socket.send(
      serializeMessage({ type: 'queue', songId: 'outro@64', entryId: 'default-1-outro@64' }),
    );
    await client.next(
      (m) => m.type === 'engine' && m.engine.currentEntryId === 'default-1-outro@64',
    );

    // Lives Playhead steht wieder an der alten Stelle (Sprung nicht übernommen)
    bridge.transport = { ...bridge.transport, positionBeats: 10 };
    bridge.emit('transport', bridge.getTransport());
    bridge.actions = [];

    client.socket.send(serializeMessage({ type: 'command', command: { action: 'play' } }));
    client.socket.send(serializeMessage({ type: 'ping', id: 2, sentAt: 2 }));
    await client.next((m) => m.type === 'pong' && m.id === 2);

    // Locator-Sprung setzt Lives Start-Marker, start_playing startet dort
    // (continue_playing würde an der Stop-Stelle weiterspielen)
    expect(bridge.actions).toEqual(['pos:64', 'jump:1', 'start']);
    expect(bridge.transport.positionBeats).toBe(64);
  });

  it('Ablauf-Import mit Programmpunkt: Stopp, Anzeige am Programmpunkt, Play startet den nächsten Song', async () => {
    const { port, bridge } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);
    bridge.emit('songLength', 128);
    bridge.emit('cuePoints', bridge.cuePoints);
    await client.next((m) => m.type === 'songs');

    const csv = 'PROGRAMM\tSONGTITEL\tARRANGEMENT\nSong 1\tIntro\tENDING: Big Ending\nBEGRÜSSUNG\t\temotional begleiten\nSong 2\tOutro\t';
    client.socket.send(serializeMessage({ type: 'setlistImportCsv', name: 'Heiligabend', csv }));
    const update = await client.next(
      (m) => m.type === 'setlists' && m.setlists.some((setlist) => setlist.name === 'Heiligabend'),
    );
    if (update.type !== 'setlists') throw new Error('unreachable');
    const imported = update.setlists.find((setlist) => setlist.name === 'Heiligabend')!;
    expect(update.activeSetlistId).toBe(imported.id);
    expect(imported.entries.map((entry) => entry.kind ?? 'song')).toEqual(['song', 'program', 'song']);
    const program = imported.entries[1];
    expect(program).toMatchObject({ kind: 'program', title: 'BEGRÜSSUNG', notes: 'emotional begleiten' });
    expect(imported.entries[0]).toMatchObject({ overrides: { ending: 'Big Ending', stopAfter: true } });

    // Intro läuft zu Ende → Stopp, Anzeige auf dem Programmpunkt
    bridge.transport = { ...bridge.transport, isPlaying: true, positionBeats: 63.8 };
    bridge.emit('transport', bridge.getTransport());
    bridge.transport = { ...bridge.transport, positionBeats: 64.2 };
    bridge.emit('transport', bridge.getTransport());
    await client.next((m) => m.type === 'engine' && m.engine.currentEntryId === program.entryId);
    expect(bridge.actions).toContain('stop');
    bridge.emit('transport', bridge.getTransport());
    bridge.actions = [];

    client.socket.send(serializeMessage({ type: 'command', command: { action: 'play' } }));
    await client.next((m) => m.type === 'engine' && m.engine.currentEntryId === imported.entries[2].entryId);
    expect(bridge.actions).toEqual(['jump:1', 'start']);
  });

  it('selectEntry wählt einen Programmpunkt, ohne den Playhead zu bewegen', async () => {
    const { port, bridge } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);
    bridge.emit('songLength', 128);
    bridge.emit('cuePoints', bridge.cuePoints);
    await client.next((m) => m.type === 'songs');
    client.socket.send(serializeMessage({ type: 'setlistImportText', name: 'T', text: 'Intro\n! PREDIGT – Begleitung?\nOutro' }));
    const update = await client.next((m) => m.type === 'setlists' && m.setlists.some((s) => s.name === 'T'));
    if (update.type !== 'setlists') throw new Error('unreachable');
    const entries = update.setlists.find((setlist) => setlist.name === 'T')!.entries;
    bridge.actions = [];

    client.socket.send(serializeMessage({ type: 'selectEntry', entryId: entries[1].entryId }));
    await client.next((m) => m.type === 'engine' && m.engine.currentEntryId === entries[1].entryId);
    expect(bridge.actions).toEqual([]);
  });

  it('lädt alte Setlists ohne kind und Programmpunkte aus dem Datenordner', async () => {
    const dataDir = await fs.mkdtemp(join(tmpdir(), 'unableset-host-'));
    try {
      await fs.writeFile(
        join(dataDir, 'setlists.json'),
        JSON.stringify({
          activeSetlistId: 'x',
          setlists: [
            {
              id: 'x',
              name: 'Gig',
              entries: [
                { entryId: 'a', songId: 'intro@0' },
                { entryId: 'p', kind: 'program', title: 'PREDIGT', notes: 'n' },
              ],
            },
          ],
        }),
      );
      const bridge = new FakeBridge();
      app = createHostApp({ bridge, serverVersion: 'test', dataDir });
      await app.ready;
      expect(app.store.getActiveSetlist().entries).toEqual([
        { entryId: 'a', songId: 'intro@0' },
        { entryId: 'p', kind: 'program', title: 'PREDIGT', notes: 'n' },
      ]);
    } finally {
      await app?.close();
      app = null;
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it('Mixer-Kommandos erreichen die Bridge', async () => {
    const { port, bridge } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);

    client.socket.send(
      serializeMessage({ type: 'mixerSet', trackIndex: 2, field: 'volume', value: 0.5 }),
    );
    client.socket.send(
      serializeMessage({ type: 'mixerSet', trackIndex: 1, field: 'mute', value: true }),
    );
    client.socket.send(serializeMessage({ type: 'ping', id: 1, sentAt: 1 }));
    await client.next((m) => m.type === 'pong');
    expect(bridge.actions).toContain('vol:2:0.5');
    expect(bridge.actions).toContain('mute:1:true');
  });

  it('ignoriert kaputte Frames, ohne die Verbindung zu beenden', async () => {
    const { port } = await setup();
    const client = await connectClient(port);
    clients.push(client.socket);

    client.socket.send('{kaputt');
    client.socket.send('{"type":"unbekannt"}');
    client.socket.send(serializeMessage({ type: 'ping', id: 1, sentAt: 1 }));

    const pong = await client.next((m) => m.type === 'pong');
    expect(pong.type).toBe('pong');
  });
});
