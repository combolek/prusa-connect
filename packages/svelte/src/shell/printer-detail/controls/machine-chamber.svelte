<!--
  Chamber: how hard the enclosure fan runs, and how bright its light is. The
  fan control is ChamberFan, which the chamber fan chip of the header draws
  too.
-->
<script lang="ts">
  import { CHAMBER_LIGHT_PATH } from '../../../domain';
  import { t } from '../../../i18n';
  import { ChamberIcon, SliderField } from '../../../primitives';
  import ChamberFan from './chamber-fan.svelte';
  import {
    blocked,
    chamberFanOf,
    groupReason,
    PERCENT_MAX,
    READING_TILE,
    SECTION_TITLE,
    VERBS,
    type SectionProps,
  } from './machine-controls';

  let { resolve, reading, busy, onCommand }: SectionProps = $props();

  const fan = $derived(resolve(chamberFanOf(reading).verb));
  const light = $derived(resolve(VERBS.chamberLight));
  const drawn = $derived(fan.kind !== 'absent' || light.kind !== 'absent');
  const reason = $derived(groupReason([fan, light]));

  const lightBlocked = $derived(blocked(light, busy));

  // A CORE One reports its light; an XL takes the light and reports nothing
  // of it. The slider shows what the printer reports, what a person picked
  // until the next report, or the firmware's default.
  const reportedLight = $derived(reading(CHAMBER_LIGHT_PATH));
  let lightPercent = $derived(reportedLight ?? PERCENT_MAX);

  const commitLight = (next: number) => {
    lightPercent = next;
    void onCommand(VERBS.chamberLight, {
      'chamber.led_intensity': String(Math.round(next)),
    });
  };
</script>

{#if drawn}
  <section class="flex flex-col gap-3 {READING_TILE}">
    <h3 class={SECTION_TITLE}>
      <ChamberIcon aria-hidden="true" class="size-4 text-muted-foreground" />
      {t('printerDetailControls.chamber.heading')}
    </h3>

    <ChamberFan {resolve} {reading} {busy} {onCommand} />

    {#if light.kind !== 'absent'}
      <div class="flex flex-col gap-2">
        <span class="text-xs font-medium text-muted-foreground">
          {t('printerDetailControls.chamber.light')}
        </span>
        <SliderField
          value={lightPercent}
          onCommit={commitLight}
          min={0}
          max={PERCENT_MAX}
          unit="%"
          label={t('printerDetailControls.chamber.light')}
          disabled={lightBlocked}
        />
      </div>
    {/if}

    {#if reason}
      <p class="text-xs text-muted-foreground">{reason}</p>
    {/if}
  </section>
{/if}
