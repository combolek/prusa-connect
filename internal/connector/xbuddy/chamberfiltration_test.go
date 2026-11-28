package xbuddy

import (
	"encoding/json"
	"strconv"
	"testing"
	"time"

	"github.com/prusa3d/prusa-connect/sdk/connectorapi"
	"github.com/prusa3d/prusa-connect/sdk/fault"
)

// chamberWithFilter is a full frame of a CORE One whose filtration backend is
// the official filter, in the shape of the firmware that reports the fan
// (src/connect/render.cpp). The cooling fans stand still, because the
// filtration fan cools the chamber in their place.
//
// The frames carry no state word. A first state is a change, and the session
// answers a change by asking the printer for its state, which would put a
// frame of its own on the wire the setter cases read.
const chamberWithFilter = `{"temp_bed":100.0,"chamber":{"temp":67.3,"target_temp":67,` +
	`"fan_1_rpm":0,"fan_2_rpm":0,"fan_pwm_target":-1,"fan_pwm":0,` +
	`"filtration_fan_rpm":2350,"filtration_fan_pwm_target":-1,"filtration_fan_pwm":40,"led_intensity":100}}`

// chamberWithoutFilter is the same printer after the filter was taken off as
// the backend: the block no longer carries the fan.
const chamberWithoutFilter = `{"temp_bed":100.0,"chamber":{"temp":66.0,"target_temp":67,` +
	`"fan_1_rpm":3100,"fan_2_rpm":3050,"fan_pwm_target":-1,"fan_pwm":55,"led_intensity":100}}`

// The firmware sends the official filter's fan in the chamber block, and it
// lands beside the cooling fans.
func TestAChamberBlockReportsTheFiltrationFan(t *testing.T) {
	t.Parallel()

	printer := standHostile(t)

	printer.text(t, chamberWithFilter)
	printer.awaitDialogTree(t, map[string]string{
		chamberFiltrationFanPath: "2350", chamberFiltrationTargetPath: "-1", chamberFiltrationPWMPath: "40",
		"/chamber/fan_1_rpm": "0",
	})
}

// A chamber block is sent whole, so one without the fan means the official
// filter is no longer the backend, and both nodes go. A reduced frame carries
// no chamber block and leaves them standing.
func TestAChamberBlockWithoutTheFanTakesItAway(t *testing.T) {
	t.Parallel()

	printer := standHostile(t)

	printer.text(t, chamberWithFilter)
	printer.awaitDialogTree(t, map[string]string{chamberFiltrationFanPath: "2350"})

	printer.text(t, `{"progress":40}`)
	printer.text(t, `{"temp_bed":99.0}`)
	printer.awaitDialogTree(t, map[string]string{bedPath: "99.0"})

	if held := printer.dialogValue(chamberFiltrationFanPath); held != "2350" {
		t.Errorf("%s reads %s after frames with no chamber block, want 2350", chamberFiltrationFanPath, held)
	}

	printer.text(t, chamberWithoutFilter)
	printer.awaitDialogTree(t, map[string]string{
		chamberFiltrationFanPath: "null", chamberFiltrationTargetPath: "null", chamberFiltrationPWMPath: "null",
		"/chamber/fan_1_rpm": "3100", "/chamber/fan_pwm": "55",
	})
}

// Released firmware sends no filtration fan, so a CORE One on it gets no node
// and no removal either.
func TestAChamberBlockOfReleasedFirmwareWritesNoFiltrationFan(t *testing.T) {
	t.Parallel()

	printer := standHostile(t)

	printer.text(t, chamberWithoutFilter)
	printer.text(t, chamberWithoutFilter)
	printer.awaitDialogTree(t, map[string]string{"/chamber/fan_1_rpm": "3100"})

	for _, path := range []string{chamberFiltrationFanPath, chamberFiltrationTargetPath, chamberFiltrationPWMPath} {
		if got := printer.dialogPatchCount(path); got != 0 {
			t.Errorf("%d patches arrived at %s from firmware that reports no filtration fan", got, path)
		}
	}
}

// setFiltrationFan is the setter's command with one target.
func setFiltrationFan(target string) connectorapi.Command {
	return connectorapi.Command{
		Verb: VerbSetChamberFiltrationFan,
		Args: map[string]string{"chamber.filtration_fan_pwm_target": target},
	}
}

// Firmware that does not know the key skips it in a SET_VALUE and still
// answers that it finished, so the setter is refused before it reaches a
// printer that has not reported the fan, and nothing is written.
func TestTheFiltrationFanSetterIsRefusedWithoutTheFan(t *testing.T) {
	t.Parallel()

	printer := standHostile(t)

	printer.text(t, chamberWithoutFilter)
	printer.awaitDialogTree(t, map[string]string{"/chamber/fan_1_rpm": "3100"})

	_, err := printer.await(t, printer.offer(t, setFiltrationFan("40")))
	if !fault.HasCode(err, connectorapi.CapabilityNotSupported.Code()) {
		t.Fatalf("the setter on a printer with no filtration fan answered %v, want %s",
			err, connectorapi.CapabilityNotSupported.Code())
	}

	printer.expectQuiet(t)
}

// Once the printer reports the fan, the target goes out as a SET_VALUE under
// the firmware's own key. When the fan stops being reported, the setter is
// refused again.
func TestTheFiltrationFanSetterReachesAPrinterThatReportsTheFan(t *testing.T) {
	t.Parallel()

	printer := standHostile(t)

	printer.text(t, chamberWithFilter)
	printer.awaitDialogTree(t, map[string]string{chamberFiltrationFanPath: "2350"})

	answered := printer.offer(t, setFiltrationFan("40"))
	id, body := printer.takeCommand(t)

	var frame struct {
		Command string         `json:"command"`
		Kwargs  map[string]any `json:"kwargs"`
	}
	if err := json.Unmarshal(body, &frame); err != nil {
		t.Fatalf("the setter wrote %q, which is not JSON: %v", body, err)
	}

	if frame.Command != setValueCommand {
		t.Errorf("the setter sent %q, want %s", frame.Command, setValueCommand)
	}

	if got, ok := frame.Kwargs["chamber.filtration_fan_pwm_target"].(float64); !ok || got != 40 {
		t.Errorf("the setter sent kwargs %v, want chamber.filtration_fan_pwm_target 40", frame.Kwargs)
	}

	printer.answer(t, id)

	if _, err := printer.await(t, answered); err != nil {
		t.Fatalf("the setter on a printer that reports the fan failed: %v", err)
	}

	printer.text(t, chamberWithoutFilter)
	printer.awaitDialogTree(t, map[string]string{chamberFiltrationFanPath: "null"})

	_, err := printer.await(t, printer.offer(t, setFiltrationFan("-1")))
	if !fault.HasCode(err, connectorapi.CapabilityNotSupported.Code()) {
		t.Fatalf("the setter after the fan went answered %v, want %s",
			err, connectorapi.CapabilityNotSupported.Code())
	}
}

// takeCommand reads one server-to-printer frame and returns its id and the
// JSON after the nine-byte header.
func (h *hostile) takeCommand(t *testing.T) (uint32, []byte) {
	t.Helper()

	if err := h.client.SetReadDeadline(time.Now().Add(hostileBudget)); err != nil {
		t.Fatalf("arm the printer's read deadline: %v", err)
	}

	_, data, err := h.client.ReadMessage()
	if err != nil {
		t.Fatalf("read a frame as the printer: %v", err)
	}

	if len(data) < hostileHeader {
		t.Fatalf("the driver wrote %q, which is shorter than the nine-byte header", data)
	}

	id, err := strconv.ParseUint(string(data[1:hostileHeader]), 16, 32)
	if err != nil {
		t.Fatalf("the driver wrote a header whose id is not eight hex digits: %q", data[:hostileHeader])
	}

	return uint32(id), data[hostileHeader:]
}
