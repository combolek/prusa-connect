import type { PrusaConnect, StreamEvent } from '@prusa/connect';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { Device } from '../../../domain';
import {
  SharedTelemetry,
  type SharedTelemetryClient,
} from '../../../data/shared-telemetry.svelte';
import { fakeClock, fakeStream, hubEvent } from '../../../data/stubs';
import { fakeDevice } from '../../../test/fakes';
import { dashboardContextOver, fakeCore } from '../fixtures';
import TileStory from '../tile-story.svelte';
import PrinterTile from './printer-tile.svelte';

const sampled = (path: string, value: number | null): StreamEvent =>
  hubEvent(
    'com.prusa.connect.device.telemetry.sampled',
    { path, value },
    'device:p1',
  );

/** A printer whose record holds these readings. */
const printer = (state: Record<string, number | boolean>): Device => {
  const device = fakeDevice('p1', 'Garage');

  return { ...device, state: { ...device.state, ...state } };
};

/** A page whose one stream the test pushes frames into. */
const pageWith = (device: Device, maxDevices?: number) => {
  const stream = fakeStream();
  const timers = fakeClock();
  let historyReads = 0;
  const client = {
    events: (() => stream.subscription) as unknown as PrusaConnect['events'],
    listDeviceHistorySamples: () => {
      historyReads += 1;

      return Promise.resolve({ items: [], next_cursor: '', truncated: false });
    },
  } as unknown as SharedTelemetryClient;
  const { context } = dashboardContextOver(fakeCore().client, [device]);
  const telemetry = new SharedTelemetry(client, {
    timers,
    ...(maxDevices === undefined ? {} : { maxDevices }),
  });

  return {
    stream,
    timers,
    telemetry,
    historyReads: () => historyReads,
    context: { ...context, telemetry },
  };
};

const show = (
  context: ReturnType<typeof pageWith>['context'],
  fields: readonly string[] = ['state', 'fans'],
) =>
  render(TileStory, {
    props: {
      context,
      tile: PrinterTile,
      type: 'printer',
      config: { device: 'p1', fields: [...fields] },
    },
  });

/** Each fan box as its whole name and its speed. */
const fans = (): string[] =>
  [...document.querySelectorAll('[data-part="printer-fans"] > div')].map(
    (box) =>
      [
        box.querySelector('dt .sr-only')?.textContent.trim(),
        box.querySelector('dd')?.textContent.trim(),
      ].join(' '),
  );

describe('PrinterTile fans', () => {
  // Every head has a print fan and a hotend fan. A printer with no chamber
  // and no enclosure shows only those.
  it('shows the two fans of the head from the record', async () => {
    const { context } = pageWith(
      printer({
        '/tools/0/print_fan_rpm': 0,
        '/tools/0/heatbreak_fan_rpm': 5200,
      }),
    );
    await show(context);

    await expect.element(page.getByText('5,200 rpm')).toBeVisible();
    expect(fans()).toEqual(['Print fan 0 rpm', 'Hotend fan 5,200 rpm']);
  });

  // Firmware that reports how hard each fan is driven gets the PWM before the
  // speed, and the stream moves the two apart.
  it('shows the PWM of a fan before its speed', async () => {
    const { context, stream, timers } = pageWith(
      printer({
        '/tools/0/print_fan_rpm': 700,
        '/tools/0/print_fan_pwm': 15,
        '/tools/0/heatbreak_fan_rpm': 5200,
        '/chamber/fan_1_rpm': 0,
        '/chamber/fan_2_rpm': 0,
        '/chamber/fan_pwm': 0,
      }),
    );
    await show(context);
    timers.advance(100);

    await expect.element(page.getByText('15% / 700 rpm')).toBeVisible();
    expect(fans()).toEqual([
      'Print fan 15% / 700 rpm',
      'Hotend fan 5,200 rpm',
      'Chamber fan 1 0% / 0 rpm',
      'Chamber fan 2 0% / 0 rpm',
    ]);

    await stream.push(sampled('/chamber/fan_pwm', 40));
    await stream.push(sampled('/tools/0/heatbreak_fan_pwm', 100));

    await expect.element(page.getByText('100% / 5,200 rpm')).toBeVisible();
    expect(fans()).toEqual([
      'Print fan 15% / 700 rpm',
      'Hotend fan 100% / 5,200 rpm',
      'Chamber fan 1 40% / 0 rpm',
      'Chamber fan 2 40% / 0 rpm',
    ]);
  });

  it('shows a speed it was never sent as a dash', async () => {
    const { context } = pageWith(printer({}));
    await show(context);

    await expect.element(page.getByText('Hotend fan')).toBeInTheDocument();
    expect(fans()).toEqual(['Print fan —', 'Hotend fan —']);
  });

  // A CORE One reports its two chamber fans. The live stream moves a speed
  // the record holds, and reads no stored history for it.
  it('moves each speed with the live stream', async () => {
    const { context, stream, timers, historyReads } = pageWith(
      printer({
        '/tools/0/print_fan_rpm': 0,
        '/tools/0/heatbreak_fan_rpm': 5200,
        '/chamber/fan_1_rpm': 0,
        '/chamber/fan_2_rpm': 0,
      }),
    );
    await show(context);
    timers.advance(100);

    await stream.push(sampled('/tools/0/print_fan_rpm', 4200));
    await stream.push(sampled('/chamber/fan_1_rpm', 3100));

    await expect.element(page.getByText('4,200 rpm')).toBeVisible();
    expect(fans()).toEqual([
      'Print fan 4,200 rpm',
      'Hotend fan 5,200 rpm',
      'Chamber fan 1 3,100 rpm',
      'Chamber fan 2 0 rpm',
    ]);
    expect(historyReads()).toBe(0);
  });

  // An XL reports its filtration fan while its enclosure is on. Once the
  // printer removes the node the box goes, whatever the record still says.
  it('shows the filtration fan while the printer reports it', async () => {
    const { context, stream, timers } = pageWith(
      printer({ '/enclosure/fan_rpm': 1500 }),
    );
    await show(context);
    timers.advance(100);

    await expect.element(page.getByText('Filtration fan')).toBeInTheDocument();
    expect(fans().at(-1)).toBe('Filtration fan 1,500 rpm');

    await stream.push(sampled('/enclosure/fan_rpm', null));

    await expect
      .element(page.getByText('Filtration fan'))
      .not.toBeInTheDocument();
  });

  // Without a heater or the fans, the tile reads nothing live.
  it('follows nothing while it shows no heater and no fans', async () => {
    const { context, telemetry, timers } = pageWith(
      printer({ '/tools/0/print_fan_rpm': 0 }),
    );
    await show(context, ['state', 'job', 'material']);
    timers.advance(100);

    await expect.element(page.getByText('Garage')).toBeVisible();
    expect(document.querySelector('[data-part="printer-fans"]')).toBeNull();
    expect(telemetry.following).toBe(0);
  });

  // A page that follows as many printers as it may refuses the tile. It shows
  // the readings in the record and says that they do not update.
  it('says the readings do not update while the page is full', async () => {
    const { context, telemetry } = pageWith(
      printer({
        '/tools/0/heatbreak_fan_rpm': 5200,
        '/temperature/bed': 60,
      }),
      1,
    );
    telemetry.follow('other');
    await show(context, ['state', 'bed', 'fans']);

    await expect.element(page.getByText('5,200 rpm')).toBeVisible();
    expect(face()).toContain('60°');
    await expect
      .element(
        page.getByText('These temperatures and fan speeds do not update.', {
          exact: false,
        }),
      )
      .toBeVisible();
  });
});

/** The words of the printer face, as one line. */
const face = (): string =>
  document.querySelector('[data-part="printer-face"]')?.textContent ?? '';

describe('PrinterTile heaters', () => {
  // The record is read once, so the tile reads each heater from the live
  // stream. A tile that shows no fans still follows the printer for them.
  it('moves the nozzle and the bed with the live stream', async () => {
    const { context, stream, timers, telemetry } = pageWith(
      printer({
        '/tools/0/nozzle_temp': 25,
        '/tools/0/nozzle_target_temp': 0,
        '/temperature/bed': 24,
      }),
    );
    await show(context, ['state', 'nozzle', 'bed']);
    timers.advance(100);
    expect(telemetry.following).toBe(1);

    await expect.element(page.getByText('25°')).toBeVisible();
    await stream.push(sampled('/tools/0/nozzle_temp', 212));
    await stream.push(sampled('/tools/0/nozzle_target_temp', 215));
    await stream.push(sampled('/temperature/bed', 58));

    // A reading and its target are one element, "212° /215°".
    await expect.poll(face).toMatch(/212°\s*\/215°/);
    expect(face()).toContain('58°');
    expect(face()).not.toContain('25°');
  });

  // The nozzle shown is the one of the head printing now.
  it('reads the nozzle of the head printing now', async () => {
    const { context, stream, timers } = pageWith(
      printer({
        '/tools/0/nozzle_temp': 30,
        '/tools/1/nozzle_temp': 200,
        '/tools/1/active': true,
      }),
    );
    await show(context, ['state', 'nozzle']);
    timers.advance(100);

    await stream.push(sampled('/tools/0/nozzle_temp', 31));
    await stream.push(sampled('/tools/1/nozzle_temp', 240));

    await expect.element(page.getByText('240°')).toBeVisible();
    expect(face()).not.toContain('31°');
  });

  // An enclosed printer gets its chamber box as soon as it reports one, and an
  // XL loses it when the enclosure is switched off, whatever the record says.
  it('shows the chamber while the printer reports it', async () => {
    const { context, stream, timers } = pageWith(
      printer({ '/temperature/chamber': 30 }),
    );
    await show(context, ['state', 'chamber']);
    timers.advance(100);

    await expect.element(page.getByText('30°')).toBeVisible();
    await stream.push(sampled('/temperature/chamber', 33));
    await expect.element(page.getByText('33°')).toBeVisible();

    await stream.push(sampled('/temperature/chamber', null));
    await expect.element(page.getByText('33°')).not.toBeInTheDocument();
    expect(face()).not.toContain('30°');
  });

  it('draws a chamber box once a printer with none in its record reports one', async () => {
    const { context, stream, timers } = pageWith(printer({}));
    await show(context, ['state', 'chamber']);
    timers.advance(100);

    await expect.element(page.getByText('Garage')).toBeVisible();
    expect(face()).not.toContain('°');

    await stream.push(sampled('/temperature/chamber', 29));
    await expect.element(page.getByText('29°')).toBeVisible();
  });
});
