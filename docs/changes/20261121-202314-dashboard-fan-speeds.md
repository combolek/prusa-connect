### Added
- The Printer card on a dashboard can show the speeds of the printer's fans, and they update live. These are the print fan and the hotend fan, the two chamber fans of a CORE One and the filtration fan of an XL with its enclosure on, and an existing card shows them once Fan speeds is turned on in its settings.
- An XL with its enclosure on now reports the speed of its filtration fan at /enclosure/fan_rpm. The node goes when the enclosure is switched off.
- A CORE One whose firmware reports the fan of the official filter now has its speed at /chamber/filtration_fan_rpm and its target at /chamber/filtration_fan_pwm_target. The new verb core.command.set_chamber_filtration_fan_target sets the target, and the server refuses it for a printer that reports no such fan.
- On a CORE One with the official filter, the Printer card on a dashboard shows the filtration fan in place of the two chamber fans. The chamber controls on the printer's page then set the filtration fan, which is the fan that holds the chamber target.

### Fixed
- The nozzle, bed and chamber temperatures on a dashboard's Printer card now update live. Before, they showed the readings from when the page was opened.
