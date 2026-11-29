<!--
  Chamber: how hard the enclosure fan runs, and how bright its light is.

  A switch from Auto to Manual starts at the PWM the fan runs at now, when the
  printer reports it, so the fan keeps its speed rather than jumping to the
  last manual one. A fan that stands still on Auto starts Manual at 0.

  In Manual the slider shows the PWM the fan runs at, when the printer reports
  it, rather than the target. The firmware raises a low target to its minimum
  and starts a still fan at a higher PWM, so the two can differ.

  The printer reports a new target at once and the PWM it gives the fan about
  a second later, so the first report after a change carries the old PWM. The
  slider keeps a picked speed until the PWM changes or PWM_HOLD_MS passes, so
  it does not jump back to the old PWM on the way.

  A CORE One with the official filter cools the chamber with the filter's fan,
  and only that fan holds the air under the chamber target. Its two cooling
  fans then stand still on Auto. So while the printer reports the filtration
  fan, the fan control is that fan's.
-->
<script lang="ts">
  import { onDestroy } from 'svelte';

  import {
    CHAMBER_FAN_PATH,
    CHAMBER_FAN_PWM_PATH,
    CHAMBER_FILTRATION_FAN_PATH,
    CHAMBER_FILTRATION_FAN_PWM_PATH,
    CHAMBER_LIGHT_PATH,
    CHAMBER_TARGET_PATH,
  } from '../../../domain';
  import { t } from '../../../i18n';
  import {
    ChamberIcon,
    SliderField,
    ToggleGroup,
    ToggleGroupItem,
  } from '../../../primitives';
  import {
    blocked,
    FAN_AUTOMATIC,
    FAN_OFF,
    groupReason,
    PERCENT_MAX,
    READING_TILE,
    SECTION_TITLE,
    VERBS,
    type SectionProps,
  } from './machine-controls';

  type FanMode = 'off' | 'auto' | 'manual';

  /** A picked speed, and the PWM the printer reported when it was picked. */
  interface Held {
    value: number;
    pwm: number;
  }

  // How long a picked speed stands over a PWM that has not changed. The
  // firmware sets the PWM in a loop that runs once a second.
  const PWM_HOLD_MS = 3000;

  let { resolve, reading, busy, onCommand }: SectionProps = $props();

  const filtered = $derived(reading(CHAMBER_FILTRATION_FAN_PATH) !== undefined);
  const fan = $derived(
    resolve(filtered ? VERBS.chamberFiltrationFan : VERBS.chamberFan),
  );
  const light = $derived(resolve(VERBS.chamberLight));
  const drawn = $derived(fan.kind !== 'absent' || light.kind !== 'absent');
  const reason = $derived(groupReason([fan, light]));

  const fanBlocked = $derived(blocked(fan, busy));
  const lightBlocked = $derived(blocked(light, busy));

  const uid = $props.id();

  // A CORE One reports its fan target and its light; an XL takes the light
  // and reports nothing of it. Each control shows what the printer reports,
  // what a person picked until the next report, or the firmware's default.
  const reportedFan = $derived(
    reading(filtered ? CHAMBER_FILTRATION_FAN_PATH : CHAMBER_FAN_PATH),
  );
  const reportedLight = $derived(reading(CHAMBER_LIGHT_PATH));
  // How hard the fan runs now, also while it runs on Auto. Only firmware that
  // reports the PWM of its fans sends it.
  const reportedPwm = $derived(
    reading(filtered ? CHAMBER_FILTRATION_FAN_PWM_PATH : CHAMBER_FAN_PWM_PATH),
  );

  // On the wire a manual target of 0 is Off. A person who picked Manual, or
  // set the speed to 0 in it, stays in Manual when the printer reports 0. A
  // page opened later reads that 0 as Off. It is a plain variable rather than
  // state, for the reason lastSpeed is one.
  let manualAtOff = false;

  const modeOf = (fan: number | undefined): FanMode => {
    if (fan !== FAN_OFF) manualAtOff = false;
    if (fan === undefined || fan < 0) return 'auto';
    if (fan === FAN_OFF) return manualAtOff ? 'manual' : 'off';

    return 'manual';
  };

  let mode = $derived<FanMode>(modeOf(reportedFan));

  // A PWM as a whole percentage the slider can show.
  const percentOf = (pwm: number): number =>
    Math.min(PERCENT_MAX, Math.max(FAN_OFF, Math.round(pwm)));

  // The speed Manual starts from: the last target above Off the printer
  // reported or a person picked, so Off and back to Manual returns to it
  // rather than to full speed. From Auto it is the PWM the fan runs at now,
  // when the printer reports it (chooseMode). It is a plain variable rather
  // than state: it changes only as a side note of a report or a pick, and
  // nothing draws it.
  let lastSpeed = PERCENT_MAX;
  // A picked speed the slider shows over the PWM it was picked against.
  let held = $state<Held>();
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => {
    clearTimeout(holdTimer);
  });

  const hold = (value: number) => {
    clearTimeout(holdTimer);
    if (reportedPwm === undefined) {
      held = undefined;

      return;
    }
    held = { value, pwm: reportedPwm };
    holdTimer = setTimeout(() => {
      held = undefined;
    }, PWM_HOLD_MS);
  };

  // The slider shows the PWM the printer reports, and the target without one.
  // A pick stands until the next report of either, and over an unchanged PWM
  // while it is held.
  let fanPercent = $derived.by(() => {
    if (reportedFan !== undefined && reportedFan > FAN_OFF) {
      lastSpeed = reportedFan;
    }
    if (held !== undefined && reportedPwm === held.pwm) return held.value;
    if (reportedPwm !== undefined) return percentOf(reportedPwm);
    if (reportedFan === FAN_OFF && manualAtOff) return FAN_OFF;

    return lastSpeed;
  });
  let lightPercent = $derived(reportedLight ?? PERCENT_MAX);

  // The fans hold the chamber under its target only while they run on their
  // own, so a target set does nothing while they are in manual mode.
  const targetIgnored = $derived(
    mode !== 'auto' &&
      resolve(VERBS.chamberTemp).kind !== 'absent' &&
      (reading(CHAMBER_TARGET_PATH) ?? 0) > 0,
  );

  const sendFan = (target: number) =>
    filtered
      ? onCommand(VERBS.chamberFiltrationFan, {
          'chamber.filtration_fan_pwm_target': String(Math.round(target)),
        })
      : onCommand(VERBS.chamberFan, {
          'chamber.fan_pwm_target': String(Math.round(target)),
        });

  const chooseMode = (next: FanMode) => {
    const previous = mode;
    manualAtOff = next === 'manual';
    mode = next;
    if (next === 'off') void sendFan(FAN_OFF);
    else if (next === 'auto') void sendFan(FAN_AUTOMATIC);
    else {
      const start =
        previous === 'auto' && reportedPwm !== undefined
          ? percentOf(reportedPwm)
          : lastSpeed;
      hold(start);
      fanPercent = start;
      if (start > FAN_OFF) lastSpeed = start;
      void sendFan(start);
    }
  };

  // The group hands back a string.
  const onMode = (next: string | undefined) => {
    if (next === 'off' || next === 'auto' || next === 'manual') {
      chooseMode(next);
    }
  };

  const commitFan = (next: number) => {
    manualAtOff = true;
    if (next > FAN_OFF) lastSpeed = next;
    hold(next);
    fanPercent = next;
    void sendFan(next);
  };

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

    {#if fan.kind !== 'absent'}
      <div class="flex flex-col gap-2">
        <span id="{uid}-fan" class="text-xs font-medium text-muted-foreground">
          {filtered
            ? t('printerDetailControls.chamber.filtrationFan')
            : t('printerDetailControls.chamber.fan')}
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          tone="primary"
          size="lg"
          value={mode}
          onValueChange={onMode}
          aria-labelledby="{uid}-fan"
          disabled={fanBlocked}
        >
          <ToggleGroupItem value="off">
            {t('printerDetailControls.chamber.off')}
          </ToggleGroupItem>
          <ToggleGroupItem value="auto">
            {t('printerDetailControls.chamber.auto')}
          </ToggleGroupItem>
          <ToggleGroupItem value="manual">
            {t('printerDetailControls.chamber.manual')}
          </ToggleGroupItem>
        </ToggleGroup>

        {#if targetIgnored}
          <p class="text-xs text-muted-foreground">
            {filtered
              ? t('printerDetailControls.chamber.filtrationTargetIgnored')
              : t('printerDetailControls.chamber.targetIgnored')}
          </p>
        {/if}

        {#if mode === 'manual'}
          <SliderField
            value={fanPercent}
            onCommit={commitFan}
            min={FAN_OFF}
            max={PERCENT_MAX}
            unit="%"
            label={filtered
              ? t('printerDetailControls.chamber.filtrationFanSpeed')
              : t('printerDetailControls.chamber.fanSpeed')}
            disabled={fanBlocked}
          />
        {/if}
      </div>
    {/if}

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
