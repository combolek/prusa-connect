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
const printer = (state: Record<string, number>): Device => {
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

  it('follows nothing while it shows no fans', async () => {
    const { context, telemetry, timers } = pageWith(
      printer({ '/tools/0/print_fan_rpm': 0 }),
    );
    await show(context, ['state', 'nozzle']);
    timers.advance(100);

    await expect.element(page.getByText('Garage')).toBeVisible();
    expect(document.querySelector('[data-part="printer-fans"]')).toBeNull();
    expect(telemetry.following).toBe(0);
  });

  // A page that follows as many printers as it may refuses the tile. It shows
  // the speeds in the record and says that they do not update.
  it('says the speeds do not update while the page is full', async () => {
    const { context, telemetry } = pageWith(
      printer({ '/tools/0/heatbreak_fan_rpm': 5200 }),
      1,
    );
    telemetry.follow('other');
    await show(context);

    await expect.element(page.getByText('5,200 rpm')).toBeVisible();
    await expect
      .element(
        page.getByText('These fan speeds do not update.', { exact: false }),
      )
      .toBeVisible();
  });
});
