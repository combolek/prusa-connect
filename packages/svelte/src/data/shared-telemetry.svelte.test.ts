import type { PrusaConnect, StreamEvent } from '@prusa/connect';
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';

import { BED_PATH, NOZZLE_PATH } from '../domain';
import {
  SharedTelemetry,
  type SharedTelemetryClient,
} from './shared-telemetry.svelte';
import { fakeClock, fakeStream, hubEvent, settled } from './stubs';

const sampled = (deviceId: string, path: string, value: unknown): StreamEvent =>
  hubEvent(
    'com.prusa.connect.device.telemetry.sampled',
    { path, value },
    `device:${deviceId}`,
  );

/** A client that records every stream it opened, and answers no history. */
const recording = () => {
  const opened: {
    origins: readonly string[];
    stream: ReturnType<typeof fakeStream>;
  }[] = [];
  const events = ((options: { origins?: readonly string[] }) => {
    const stream = fakeStream();
    opened.push({ origins: options.origins ?? [], stream });

    return stream.subscription;
  }) as unknown as PrusaConnect['events'];
  const empty = () =>
    Promise.resolve({ items: [], next_cursor: '', truncated: false });
  const client = {
    events,
    listDeviceHistorySamples: empty,
    listDeviceHistoryFacts: empty,
  } as unknown as SharedTelemetryClient;

  return { client, opened };
};

describe('SharedTelemetry', () => {
  it('follows every charted printer through one stream', () => {
    const clock = fakeClock();
    const { client, opened } = recording();
    const hub = new SharedTelemetry(client, { timers: clock });

    hub.follow('a');
    hub.follow('b');
    hub.follow('a');
    clock.advance(100);

    expect(opened).toHaveLength(1);
    expect(opened[0]?.origins).toEqual(['device:a', 'device:b']);
    expect(hub.following).toBe(2);
  });

  it('opens the stream again when the set changes, and closes it when nobody follows', () => {
    const clock = fakeClock();
    const { client, opened } = recording();
    const hub = new SharedTelemetry(client, { timers: clock });

    const releaseA = hub.follow('a');
    const releaseB = hub.follow('b');
    clock.advance(100);

    releaseA?.();
    releaseA?.();
    clock.advance(100);
    expect(opened).toHaveLength(2);
    expect(opened[0]?.stream.closed).toBe(true);
    expect(opened[1]?.origins).toEqual(['device:b']);

    releaseB?.();
    clock.advance(100);
    expect(opened[1]?.stream.closed).toBe(true);
    expect(opened).toHaveLength(2);
    expect(hub.following).toBe(0);
  });

  it('follows no more printers than its limit', () => {
    const { client } = recording();
    const hub = new SharedTelemetry(client, {
      timers: fakeClock(),
      maxDevices: 2,
    });

    expect(hub.follow('a')).toBeDefined();
    expect(hub.follow('b')).toBeDefined();
    expect(hub.follow('c')).toBeUndefined();
    expect(hub.follow('a')).toBeDefined();
  });

  it('keeps the charted readings of a followed printer and drops the rest', async () => {
    const clock = fakeClock();
    const { client, opened } = recording();
    const hub = new SharedTelemetry(client, { timers: clock });
    hub.follow('a');
    clock.advance(100);
    await settled();

    const stream = opened[0]?.stream;
    await stream?.push(sampled('a', NOZZLE_PATH, 215));
    await stream?.push(sampled('a', '/speed', 100));
    await stream?.push(sampled('z', NOZZLE_PATH, 30));

    expect(hub.points('a', NOZZLE_PATH).map((point) => point.value)).toEqual([
      215,
    ]);
    expect(hub.points('a', '/speed')).toEqual([]);
    expect(hub.points('z', NOZZLE_PATH)).toEqual([]);
  });

  it('redraws only what reads the series a frame belongs to', () => {
    const { client } = recording();
    const hub = new SharedTelemetry(client, { timers: fakeClock() });
    hub.follow('a');
    hub.follow('b');
    const counts = { aNozzle: 0, aBed: 0, bNozzle: 0 };

    const stop = $effect.root(() => {
      $effect(() => {
        hub.points('a', NOZZLE_PATH);
        counts.aNozzle += 1;
      });
      $effect(() => {
        hub.points('a', BED_PATH);
        counts.aBed += 1;
      });
      $effect(() => {
        hub.points('b', NOZZLE_PATH);
        counts.bNozzle += 1;
      });
    });
    flushSync();
    expect(counts).toEqual({ aNozzle: 1, aBed: 1, bNozzle: 1 });

    hub.apply(sampled('a', NOZZLE_PATH, 215));
    flushSync();
    expect(counts).toEqual({ aNozzle: 2, aBed: 1, bNozzle: 1 });

    // A path no chart draws, and a printer nobody follows, change nothing.
    hub.apply(sampled('a', '/speed', 100));
    hub.apply(sampled('z', NOZZLE_PATH, 30));
    flushSync();
    expect(counts).toEqual({ aNozzle: 2, aBed: 1, bNozzle: 1 });

    stop();
  });

  // A card of one printer shows the newest speed of each fan and charts none.
  // A fan the printer removed reads null, so the card does not fall back to
  // the older speed in the device record.
  it('keeps the newest speed of each fan, and null for a fan that went', () => {
    const { client } = recording();
    const hub = new SharedTelemetry(client, { timers: fakeClock() });
    hub.follow('a', { history: false });

    hub.apply(sampled('a', '/tools/0/print_fan_rpm', 4000));
    hub.apply(sampled('a', '/tools/0/print_fan_rpm', 4200));
    hub.apply(sampled('a', '/enclosure/fan_rpm', 1500));
    hub.apply(sampled('z', '/tools/0/print_fan_rpm', 100));

    expect(hub.latest('a', '/tools/0/print_fan_rpm')).toBe(4200);
    expect(hub.latest('a', '/enclosure/fan_rpm')).toBe(1500);
    expect(hub.latest('a', '/chamber/fan_1_rpm')).toBeUndefined();
    expect(hub.latest('z', '/tools/0/print_fan_rpm')).toBeUndefined();
    expect(hub.points('a', '/tools/0/print_fan_rpm')).toEqual([]);

    hub.apply(sampled('a', '/enclosure/fan_rpm', null));
    expect(hub.latest('a', '/enclosure/fan_rpm')).toBeNull();
    // A removed node on a path no card reads is kept nowhere.
    hub.apply(sampled('a', '/speed', null));
    expect(hub.latest('a', '/speed')).toBeUndefined();
  });

  // A card of one printer reads every heater live. A temperature a chart
  // draws still grows its line, and the nozzle of a head no chart draws is
  // only a reading. The chamber of an XL goes when its enclosure is off.
  it('keeps the newest temperature of every heater beside the charted lines', () => {
    const { client } = recording();
    const hub = new SharedTelemetry(client, { timers: fakeClock() });
    hub.follow('a', { history: false });

    hub.apply(sampled('a', NOZZLE_PATH, 214));
    hub.apply(sampled('a', NOZZLE_PATH, 215));
    hub.apply(sampled('a', '/tools/1/nozzle_target_temp', 250));
    hub.apply(sampled('a', BED_PATH, 60));
    hub.apply(sampled('a', '/temperature/chamber', 31));

    expect(hub.latest('a', NOZZLE_PATH)).toBe(215);
    expect(hub.points('a', NOZZLE_PATH).map((point) => point.value)).toEqual([
      214, 215,
    ]);
    expect(hub.latest('a', '/tools/1/nozzle_target_temp')).toBe(250);
    expect(hub.points('a', '/tools/1/nozzle_target_temp')).toEqual([]);
    expect(hub.latest('a', BED_PATH)).toBe(60);

    hub.apply(sampled('a', '/temperature/chamber', null));
    expect(hub.latest('a', '/temperature/chamber')).toBeNull();
  });

  // The first speed of a fan adds a key, which every reader of a fan not seen
  // yet hears once. After that a frame redraws only the reader of its own fan.
  it('redraws only what reads the fan a frame belongs to', () => {
    const { client } = recording();
    const hub = new SharedTelemetry(client, { timers: fakeClock() });
    hub.follow('a', { history: false });
    hub.apply(sampled('a', '/tools/0/print_fan_rpm', 4000));
    hub.apply(sampled('a', '/tools/0/heatbreak_fan_rpm', 6000));
    const counts = { print: 0, hotend: 0 };

    const stop = $effect.root(() => {
      $effect(() => {
        hub.latest('a', '/tools/0/print_fan_rpm');
        counts.print += 1;
      });
      $effect(() => {
        hub.latest('a', '/tools/0/heatbreak_fan_rpm');
        counts.hotend += 1;
      });
    });
    flushSync();

    hub.apply(sampled('a', '/tools/0/print_fan_rpm', 4200));
    hub.apply(sampled('a', NOZZLE_PATH, 215));
    flushSync();
    expect(counts).toEqual({ print: 2, hotend: 1 });

    stop();
  });

  // Only a chart needs the stored hour. A card of fans that follows first
  // reads none, and a chart that follows the same printer later reads it once.
  it('reads the stored readings only for a chart, and once', async () => {
    const { client } = recording();
    let reads = 0;
    const counting = {
      ...client,
      listDeviceHistorySamples: () => {
        reads += 1;

        return Promise.resolve({
          items: [],
          next_cursor: '',
          truncated: false,
        });
      },
    } as unknown as SharedTelemetryClient;
    const hub = new SharedTelemetry(counting, { timers: fakeClock() });

    hub.follow('a', { history: false });
    expect(hub.loading('a')).toBe(false);
    await settled();
    expect(reads).toBe(0);

    hub.follow('a');
    expect(hub.loading('a')).toBe(true);
    await vi.waitFor(() => {
      expect(hub.loading('a')).toBe(false);
    });
    const read = reads;
    expect(read).toBeGreaterThan(0);

    hub.follow('a');
    expect(hub.loading('a')).toBe(false);
    await settled();
    expect(reads).toBe(read);
  });

  it('keeps an hour of live points of one path, and drops the oldest', () => {
    const { client } = recording();
    const hub = new SharedTelemetry(client, { timers: fakeClock() });
    hub.follow('a');
    const start = Date.UTC(2026, 9, 8, 9, 0, 0);

    for (let index = 0; index < 1805; index++) {
      const frame = sampled('a', NOZZLE_PATH, index);
      const envelope = frame.envelope;
      if (envelope === undefined)
        throw new Error('a hub event has an envelope');
      hub.apply({
        ...frame,
        envelope: {
          ...envelope,
          time: new Date(start + index * 2000).toISOString(),
        },
      });
    }

    const points = hub.points('a', NOZZLE_PATH);
    expect(points).toHaveLength(1800);
    expect(points[0]?.value).toBe(5);
    expect(points.at(-1)?.value).toBe(1804);
  });

  it('tells a reader when a followed printer is let go', () => {
    const { client } = recording();
    const hub = new SharedTelemetry(client, {
      timers: fakeClock(),
      maxDevices: 1,
    });
    const seen: number[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(hub.following);
      });
    });
    flushSync();

    const release = hub.follow('a');
    flushSync();
    expect(hub.follow('b')).toBeUndefined();
    release?.();
    flushSync();

    expect(seen).toEqual([0, 1, 0]);
    expect(hub.follow('b')).toBeDefined();
    stop();
  });

  it('forgets everything when the page goes away', () => {
    const clock = fakeClock();
    const { client, opened } = recording();
    const hub = new SharedTelemetry(client, { timers: clock });
    hub.follow('a');
    clock.advance(100);

    hub.close();
    expect(opened[0]?.stream.closed).toBe(true);
    expect(hub.following).toBe(0);
    expect(clock.pending).toBe(0);
  });
});
