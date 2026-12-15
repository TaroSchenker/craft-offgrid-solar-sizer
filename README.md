# Off-Grid Solar & Battery Sizer for Craft CMS 4 & 5

100% offline off-grid solar and electrical engineering calculator plugin (`gridwright/craft-offgrid-solar-sizer`) for Craft CMS 4 and Craft CMS 5.

All battery chemistry constants, NREL PVWatts derating factors, NEC Chapter 9 Table 8 75°C resistance tables, NEC 310.16 / ABYC E-11 ampacity tables, NEC 240.6(A) standard fuse sizes, and IEC 60228 metric cross-sections are bundled locally in `src/data/gridwright-reference.json`. Zero external APIs, zero third-party CDNs, zero affiliate links, and zero unsolicited frontend credit links.

## Installation

```bash
composer require gridwright/craft-offgrid-solar-sizer
php craft plugin/install offgrid-solar-sizer
```

## Twig Usage

Render the interactive 5-tab calculator widget (Light Blueprint or Dark Slate theme):

```twig
{{ craft.offgridSolarSizer.render({
  defaultTab: 'battery',
  defaultVoltage: 12,
  defaultChemistry: 'lifepo4',
  theme: 'blueprint'
}) }}
```

Or include the Twig template directly:

```twig
{% include 'offgrid-solar-sizer/widget' with {
  defaultTab: 'wire',
  theme: 'slate'
} %}
```

### Server-Side Twig Helpers

```twig
{% set bank = craft.offgridSolarSizer.batteryBank(1000, 2, 'lifepo4', 12, 'ac', 1.0) %}
{# bank.minAh => 218, bank.suggestedAh => 280, bank.totalWh => 3584, bank.usableWh => 2867.2 #}

{% set runtime = craft.offgridSolarSizer.batteryRuntime(100, 100, 'lifepo4', 12, 0.90) %}
{# runtime.runtimeHours => 9.216 #}

{% set solar = craft.offgridSolarSizer.solarArray(1000, 5, 0.80, 45.0, 2, -10, -0.30) %}
{# solar.requiredSolarWatts => 250, solar.coldVoc => 99.45 #}

{% set inv = craft.offgridSolarSizer.inverterSize(500, 1.5, 12) %}
{# inv.peakW => 750, inv.minContinuousW => 700, inv.suggestedW => 1000, inv.fuseA => 125 #}

{% set wire = craft.offgridSolarSizer.wireGauge(600, 12, 10, 0.03, 'bundled') %}
{# wire.gauge => '4', wire.limitedBy => 'voltage drop', wire.dropVolts => 0.308, wire.iecMm2 => 25, wire.fuseA => 70 #}

{% set vd = craft.offgridSolarSizer.voltageDrop(25, '10', 20, 12, 'copper', 'dc') %}
{# vd.voltageDrop => 1.21, vd.voltageDropPercent => 10.08, vd.voltageAtLoad => 10.79, vd.powerLoss => 24.2 #}
```

## Important Engineering Notice

Preliminary planning estimates only. Calculations do not replace NEC/IEC code verification, licensed electrical engineering sign-off, or local AHJ (Authority Having Jurisdiction) inspection.

## License

MIT License. Maintained by [GridWright](https://gridwright.com/) (Known by One, LLC).
