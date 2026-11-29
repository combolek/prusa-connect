<!--
  The fan that cools the chamber: Off, Auto or Manual, and the speed in
  Manual. The Chamber section of Controls and the chamber fan chip of the
  header both draw it, so the two behave the same. Which fan it is comes from
  chamberFanOf.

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
-->
<script lang="ts">
  import { onDestroy } from 'svelte';

  import { CHAMBER_TARGET_PATH } from '../../../domain';
  import { t } from '../../../i18n';
  import {
    SliderField,
    ToggleGroup,
    ToggleGroupItem,
  } from '../../../primitives';
  import {
    blocked,
    chamberFanOf,
    FAN_AUTOMATIC,
    FAN_OFF,
    PERCENT_MAX,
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

  let {
    resolve,
    reading,
    busy,
    onCommand,
    labelledby,
    stacked = false,
  }: SectionProps & {
    /**
     * The id of a heading that names the fan already. Absent, the control
     * draws its own name above the modes.
     */
    labelledby?: string | undefined;
    /** The speed's number goes under the slider, for a narrow surface. */
    stacked?: boolean;
  } = $props();

  const chamberFan = $derived(chamberFanOf(reading));
  const filtered = $derived(chamberFan.filtered);
  const fan = $derived(resolve(chamberFan.verb));
  const fanBlocked = $derived(blocked(fan, busy));

  const uid = $props.id();

  const reportedFan = $derived(reading(chamberFan.targetPath));
  // How hard the fan runs now, also while it runs on Auto. Only firmware that
  // reports the PWM of its fans sends it.
  const reportedPwm = $derived(reading(chamberFan.pwmPath));

  // On the wire a manual target of 0 is Off. A person who picked Manual, or
  // set the speed to 0 in it, stays in Manual when the printer reports 0. A
  // control drawn later reads that 0 as Off. It is a plain variable rather
  // than state, for the reason lastSpeed is one.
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

  // The fans hold the chamber under its target only while they run on their
  // own, so a target set does nothing while they are in manual mode.
  const targetIgnored = $derived(
    mode !== 'auto' &&
      resolve(VERBS.chamberTemp).kind !== 'absent' &&
      (reading(CHAMBER_TARGET_PATH) ?? 0) > 0,
  );

  const sendFan = (target: number) =>
    onCommand(chamberFan.verb, {
      [chamberFan.argument]: String(Math.round(target)),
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
</script>

{#if fan.kind !== 'absent'}
  <div class="flex flex-col gap-2">
    {#if labelledby === undefined}
      <span id="{uid}-fan" class="text-xs font-medium text-muted-foreground">
        {filtered
          ? t('printerDetailControls.chamber.filtrationFan')
          : t('printerDetailControls.chamber.fan')}
      </span>
    {/if}
    <ToggleGroup
      type="single"
      variant="outline"
      tone="primary"
      size="lg"
      value={mode}
      onValueChange={onMode}
      aria-labelledby={labelledby ?? `${uid}-fan`}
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
        {stacked}
      />
    {/if}
  </div>
{/if}
