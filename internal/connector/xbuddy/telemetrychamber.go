package xbuddy

import (
	"encoding/json"
	"slices"

	"github.com/prusa3d/prusa-connect/sdk/connectorapi"
)

// The chamber's air temperature and the target it is held to. They sit beside
// the bed's, because the chamber is the third heater a person sets.
const (
	chamberTempPath   = "/temperature/chamber"
	chamberTargetPath = "/temperature/chamber_target"
)

// enclosureFanPath is the speed of the filtration fan of an XL enclosure, in
// revolutions per minute. The firmware reads it from the enclosure fan
// (src/connect/marlin_printer.cpp) and sends it as the enclosure block's
// fan_rpm.
const enclosureFanPath = "/enclosure/fan_rpm"

// The filtration fan of a CORE One with the official filter: its speed in
// revolutions per minute, its target in the encoding of fan_pwm_target, -1
// while it runs on its own and a percentage while it is set by hand, and the
// PWM it runs at now in percent.
//
// The firmware sends the two in the chamber block only while the official
// filter is the filtration backend. The filtration fan then cools the chamber
// in place of the two cooling fans, which run only when set by hand
// (src/feature/xbuddy_extension/xbuddy_extension.cpp). Released firmware up to
// 8.0.2 sends none of them, and only firmware built from
// Prusa-Firmware-Buddy 07f20db2 and later sends the PWM.
const (
	chamberFiltrationFanPath    = "/chamber/filtration_fan_rpm"
	chamberFiltrationTargetPath = "/chamber/filtration_fan_pwm_target"
	chamberFiltrationPWMPath    = "/chamber/filtration_fan_pwm" //nolint:gosec // G101 takes the "pw" of "pwm" for a password.
)

// chamberFiltrationKeys is the filtration fan keys of a chamber block, in the
// order they are written.
//
//nolint:gochecknoglobals // a read-only list.
var chamberFiltrationKeys = []string{"filtration_fan_pwm", "filtration_fan_pwm_target", "filtration_fan_rpm"}

// chamberFiltrationPaths is where the filtration fan keys of a chamber block
// land, keyed by the firmware's name.
//
//nolint:gochecknoglobals // a read-only lookup table.
var chamberFiltrationPaths = map[string]string{
	"filtration_fan_pwm":        chamberFiltrationPWMPath,
	"filtration_fan_pwm_target": chamberFiltrationTargetPath,
	"filtration_fan_rpm":        chamberFiltrationFanPath,
}

// chamberPaths is where the rest of a chamber block lands. Each key keeps the
// firmware's name, which is also the argument its setter takes. A fan target
// of -1 means the fans run on their own, and the light is a percentage.
// fan_pwm is the PWM both cooling fans run at now, in percent, whatever set
// it. Only firmware built from Prusa-Firmware-Buddy 07f20db2 and later sends it.
//
//nolint:gochecknoglobals,gosec // a read-only lookup table. G101 takes the "pw" of "fan_pwm_target" for a password.
var chamberPaths = map[string]string{
	"fan_pwm":        "/chamber/fan_pwm",
	"fan_pwm_target": "/chamber/fan_pwm_target",
	"fan_1_rpm":      "/chamber/fan_1_rpm",
	"fan_2_rpm":      "/chamber/fan_2_rpm",
	"led_intensity":  "/chamber/led_intensity",
}

// reportChamber writes what one telemetry frame says about the air inside the
// printer, its fans and its light.
//
// A chamber block also carries the filtration fan while the official filter is
// fitted. The block is sent whole, so a block without the fan removes what
// this session wrote of it.
//
// Two blocks carry it (Prusa-Firmware-Buddy, src/connect/render.cpp). A CORE
// One and a CORE One L send a chamber block in every full frame, with the
// reading and the target. An XL sends an enclosure block while an enclosure is
// fitted and switched on. It has a reading and no target, because the XL does
// not heat its enclosure, and the speed of its filtration fan.
//
// The firmware writes 0 for a reading it does not have
// (src/connect/marlin_printer.cpp). Air inside a printer at 0 C is no reading,
// so the node goes, as a flow of 0 does. A target of 0 is the firmware's word
// for no target and stays 0, as the bed's does.
//
// Reduced frames carry neither block, so the reading the last full frame wrote
// stands. A full frame, the one that carries temp_bed, with neither block
// means the enclosure was switched off, and the reading and the fan speed go.
func (s *Session) reportChamber(fields map[string]json.RawMessage) {
	if raw, present := fields["chamber"]; present {
		s.reportChamberBlock(chamberBlock(raw))

		return
	}

	if raw, present := fields["enclosure"]; present {
		s.reportEnclosureBlock(chamberBlock(raw))

		return
	}

	if _, full := fields["temp_bed"]; !full {
		return
	}

	if s.chamberReported {
		s.reportChamberReading(nullValue)
	}

	if s.enclosureFanReported {
		s.enclosureFanReported = false
		s.report(connectorapi.StatePatch{Path: enclosureFanPath, Value: nullValue})
	}
}

// reportChamberBlock writes the chamber block of a CORE One: the reading, the
// target, the cooling fans, the light and the filtration fan.
func (s *Session) reportChamberBlock(block map[string]json.RawMessage) {
	if temp, said := block["temp"]; said {
		s.reportChamberReading(readingOrNull(temp))
	}

	if target, said := block["target_temp"]; said {
		s.report(connectorapi.StatePatch{Path: chamberTargetPath, Value: target})
	}

	keys := make([]string, 0, len(chamberPaths))
	for key := range chamberPaths {
		keys = append(keys, key)
	}

	slices.Sort(keys)

	for _, key := range keys {
		if value, said := block[key]; said {
			s.report(connectorapi.StatePatch{Path: chamberPaths[key], Value: value})
		}
	}

	// A block that is not an object says nothing about the fan, so it
	// removes nothing either.
	if block != nil {
		s.reportChamberFiltration(block)
	}
}

// reportEnclosureBlock writes the enclosure block of an XL: the reading and the
// speed of the filtration fan.
func (s *Session) reportEnclosureBlock(block map[string]json.RawMessage) {
	if temp, said := block["temp"]; said {
		s.reportChamberReading(readingOrNull(temp))
	}

	// A fan that stands still reports 0, and 0 is a speed, not a missing
	// reading.
	if rpm, said := block["fan_rpm"]; said {
		s.enclosureFanReported = true
		s.report(connectorapi.StatePatch{Path: enclosureFanPath, Value: rpm})
	}
}

// reportChamberFiltration writes the filtration fan of one chamber block, and
// removes the nodes a block without it leaves behind. The command path reads
// whether the fan is fitted, so a setter for it goes only to a printer that
// reports one.
func (s *Session) reportChamberFiltration(block map[string]json.RawMessage) {
	fitted := false

	for _, key := range chamberFiltrationKeys {
		if value, said := block[key]; said {
			fitted = true

			s.report(connectorapi.StatePatch{Path: chamberFiltrationPaths[key], Value: value})
		}
	}

	if fitted {
		s.chamberFiltration.Store(true)

		return
	}

	if s.chamberFiltration.Swap(false) {
		for _, key := range chamberFiltrationKeys {
			s.report(connectorapi.StatePatch{Path: chamberFiltrationPaths[key], Value: nullValue})
		}
	}
}

// reportChamberReading writes the chamber's reading and remembers whether one
// stands, so that a full frame with no block removes only a reading this
// session wrote. A printer with no chamber never gets the node.
func (s *Session) reportChamberReading(value json.RawMessage) {
	s.chamberReported = string(value) != string(nullValue)
	s.report(connectorapi.StatePatch{Path: chamberTempPath, Value: value})
}

// chamberBlock reads a block of numbers. Only numbers are kept, so a value of
// another type, null included, is a key the block did not carry.
func chamberBlock(raw json.RawMessage) map[string]json.RawMessage {
	var block map[string]json.RawMessage
	if err := json.Unmarshal(raw, &block); err != nil {
		return nil
	}

	for key, value := range block {
		// A JSON null unmarshals into a float64 without an error, and it is
		// no number either.
		var number float64
		if string(value) == "null" || json.Unmarshal(value, &number) != nil {
			delete(block, key)
		}
	}

	return block
}

// readingOrNull passes a temperature on as the printer encoded it, and a 0 as
// null.
func readingOrNull(value json.RawMessage) json.RawMessage {
	var number float64
	if json.Unmarshal(value, &number) == nil && number == 0 {
		return nullValue
	}

	return value
}
