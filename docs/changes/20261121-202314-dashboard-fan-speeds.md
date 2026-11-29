### Added
- The Printer card on a dashboard can show the speeds of the printer's fans, and they update live. These are the print fan and the hotend fan, the two chamber fans of a CORE One and the filtration fan of an XL with its enclosure on, and an existing card shows them once Fan speeds is turned on in its settings.
- An XL with its enclosure on now reports the speed of its filtration fan at /enclosure/fan_rpm. The node goes when the enclosure is switched off.
- A CORE One whose firmware reports the fan of the official filter now has its speed at /chamber/filtration_fan_rpm and its target at /chamber/filtration_fan_pwm_target. The new verb core.command.set_chamber_filtration_fan_target sets the target, and the server refuses it for a printer that reports no such fan.
- On a CORE One with the official filter, the Printer card on a dashboard shows the filtration fan in place of the two chamber fans. The chamber controls on the printer's page then set the filtration fan, which is the fan that holds the chamber target.
- A printer whose firmware reports how hard its fans are driven now has that PWM, in percent, beside each fan speed. It is at /tools/<id>/print_fan_pwm and /tools/<id>/heatbreak_fan_pwm, and on a CORE One also at /chamber/fan_pwm and /chamber/filtration_fan_pwm. Each tool of the device record carries print_fan_pwm and heatbreak_fan_pwm. Unlike a fan target, the PWM is also known while a fan runs on its own.
- [sdk] connectorapi names the PWM of a head's two fans: the tool members PrintFanPWM and HeatbreakFanPWM, and the fields of the same names on Tool. A driver writes them in percent, from 0 to 100.
- Each fan on a dashboard's Printer card shows its PWM before its speed, such as 15% / 700 rpm, when the printer reports it. A box too narrow for both breaks the line after the slash.
- The readings at the top of a printer's page now end with the fan that cools the chamber, such as 30% / 1,298 rpm. It opens the same Off, Auto and Manual control as the chamber controls of the page. On a CORE One with the official filter it is the filtration fan, and otherwise it is the two chamber fans, with the speed of the faster one.
- The Measurements chart on a printer's History tab can draw the PWM of the filtration fan of a CORE One with the official filter. While it is drawn, a scale from 0 to 100% is at the side opposite the temperatures, and it is drawn beside any other reading.

### Changed
- In the chamber controls on a printer's page, Manual now starts at the PWM the fan runs at on Auto, when the printer reports it. Before, it started at the last manual speed, or at full speed, so the fan could change speed at once. A fan that stands still on Auto starts Manual at 0, and the control stays in Manual.
- In Manual, the chamber fan slider on a printer's page now shows the PWM the fan runs at, when the printer reports it, and follows it as it changes. Before, it showed the target, and the firmware can run a fan faster than its target, such as at its minimum PWM. After a change the slider keeps the new speed until the PWM follows it, for up to 3 seconds.
- The Measurements chart on a printer's History tab is half as tall again, so lines that lie close together are easier to tell apart. The charts elsewhere keep their height.

### Fixed
- The nozzle, bed and chamber temperatures on a dashboard's Printer card now update live. Before, they showed the readings from when the page was opened.
- The sliders on a printer's page, such as the chamber fan, the chamber light and the print speed, now show the value the printer reports after a change. Before, when the printer reported the value the slider had before the change, the slider showed the changed value again.
