<!--
  One printer, the size of the tile a person gave it. What it draws before
  there is a printer to draw is one-printer.svelte's.

  The device record is read once, and the fleet keeps only the state and the
  print on it current. So while the tile shows a heater or the fans, it
  follows the printer on the page's one live stream (shared-telemetry.svelte.ts)
  and reads the newest temperatures and fan speeds there. Until a frame
  arrives, and while the page follows as many printers as it may, it reads the
  record, and says that those readings do not update.
-->
<script lang="ts">
  import {
    BED_PATH,
    BED_TARGET_PATH,
    CHAMBER_PATH,
    CHAMBER_TARGET_PATH,
    fansOf,
    type FanReading,
    nozzlePath,
    nozzleTargetPath,
  } from '../../../domain';
  import { PrinterGlyphIcon, TilePanel } from '../../../primitives';
  import { onMount, untrack } from 'svelte';
  import { SHARED_TELEMETRY_MAX_DEVICES } from '../../../data';

  import type { PrinterView } from '../printers';
  import { t } from '../../../i18n';
  import { dashboardContext } from '../context';
  import { type PrinterField, printerSettings } from './config';
  import OnePrinter from './one-printer.svelte';
  import PrinterFace from './printer-face.svelte';
  import type { CardProps } from '../../../slots';

  let { config, title }: CardProps = $props();

  const { cameras, printers, telemetry } = dashboardContext();

  const settings = $derived(printerSettings(config));
  // A word, so a tile replaced by a move or by a new read of the dashboard
  // does not let the frames go and take them again.
  const wantsFrame = $derived(settings.picture === 'camera');

  /** The newest still frame of a printer's camera, when it has one. */
  const frameOf = (id: string): string | undefined => {
    if (!wantsFrame) return undefined;
    const camera = cameras.of(id);

    return camera === undefined ? undefined : cameras.frame(camera);
  };

  // The list of cameras is read once, as the tile mounts. A tile switched to
  // a camera later finds it read by the settings form it was switched in.
  onMount(() => {
    if (wantsFrame) cameras.load();
  });

  // The frames tick only while a tile shows one.
  $effect(() => {
    if (!wantsFrame) return;

    return cameras.hold();
  });

  /** The facts the tile reads from the live stream. */
  const LIVE_FIELDS: readonly PrinterField[] = [
    'nozzle',
    'bed',
    'chamber',
    'fans',
  ];

  const wantsLive = $derived(
    settings.fields.some((field) => LIVE_FIELDS.includes(field)),
  );

  // The id alone, so a fleet update that leaves the printer the same does not
  // let the printer go and follow it again.
  const liveDevice = $derived(
    wantsLive && settings.device !== ''
      ? printers.view(settings.device)?.id
      : undefined,
  );

  /** The printer whose readings this tile reads live, once the page took it. */
  let followed = $state<string | undefined>(undefined);
  /**
   * How many printers the page followed when it refused this tile, or
   * undefined while it did not refuse it.
   */
  let refusedAt = $state<number | undefined>(undefined);

  // Following is a subscription to the outside world, which is what an effect
  // is for (svelte-data.md). A tile draws no chart, so it needs no stored
  // history.
  $effect(() => {
    const id = liveDevice;
    if (id === undefined) return;
    // Taken outside the effect's graph, so following does not make the tile
    // let its own printer go and take it again.
    const release = untrack(() => telemetry.follow(id, { history: false }));
    if (release === undefined) {
      // The page follows as many printers as it may, and the tile reads the
      // record. The count is read only while the page is full, so the effect
      // runs again, and the tile tries again, once another tile lets one go.
      refusedAt = telemetry.following;

      return () => {
        refusedAt = undefined;
      };
    }
    followed = id;

    return () => {
      release();
      followed = undefined;
    };
  });

  /**
   * One reading of a printer: the newest live value first, and the record's
   * second. A node the printer removed is gone, whatever the record says.
   */
  const readingOf = (
    view: PrinterView,
    path: string,
    recorded: number | undefined,
  ): number | undefined => {
    if (followed !== view.id) return recorded;
    const live = telemetry.latest(view.id, path);
    if (live === null) return undefined;

    return live ?? recorded;
  };

  /** The printer with its heaters at their newest readings. */
  const liveViewOf = (view: PrinterView): PrinterView =>
    followed === view.id
      ? {
          ...view,
          nozzle: readingOf(view, nozzlePath(view.head), view.nozzle),
          nozzleTarget: readingOf(
            view,
            nozzleTargetPath(view.head),
            view.nozzleTarget,
          ),
          bed: readingOf(view, BED_PATH, view.bed),
          bedTarget: readingOf(view, BED_TARGET_PATH, view.bedTarget),
          chamber: readingOf(view, CHAMBER_PATH, view.chamber),
          chamberTarget: readingOf(
            view,
            CHAMBER_TARGET_PATH,
            view.chamberTarget,
          ),
        }
      : view;

  /** The fans of a printer, each at its newest speed. */
  const fanReadings = (view: PrinterView): readonly FanReading[] =>
    settings.fields.includes('fans')
      ? fansOf((path) => readingOf(view, path, view.fanSpeeds[path]), view.head)
      : [];
</script>

<TilePanel {title}>
  <OnePrinter
    device={settings.device}
    icon={PrinterGlyphIcon}
    pickNote={t('dashboard.printer.pickNote')}
  >
    {#snippet children(view: PrinterView)}
      <PrinterFace
        view={liveViewOf(view)}
        fields={settings.fields}
        picture={settings.picture}
        frame={frameOf(view.id)}
        fans={fanReadings(view)}
        liveNote={refusedAt === undefined
          ? undefined
          : t('dashboard.printer.notLive', {
              most: SHARED_TELEMETRY_MAX_DEVICES,
            })}
      />
    {/snippet}
  </OnePrinter>
</TilePanel>
