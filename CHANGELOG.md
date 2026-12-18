# Changelog

All notable changes to **Off-Grid Solar & Battery Sizer** (`gridwright/craft-offgrid-solar-sizer`) are documented in this file.

## 1.0.1 - 2026-12-18

### Changed
- `extra.developer` and `extra.developerUrl` in `composer.json` now name the publishing Craft Console organization (Known by One, https://knownbyone.com), as the Plugin Store requires. No code changes.

## 1.0.0 - 2026-12-15

### Added
- Initial MIT release for Craft CMS 4 and Craft CMS 5 (`PHP >= 8.0.2`).
- `craft.offgridSolarSizer` Twig variable and companion `gw_*` Twig functions backed by locally bundled `src/data/gridwright-reference.json`.
- 100% offline deterministic calculations for Load Audit, Solar Array & MPPT Cold Voc, Battery Bank & Peukert Runtime (LiFePO4/AGM/Lead Acid), Inverter Sizer & NEC 125% Fuse, and DC/AC Wire Gauge & Voltage Drop (AWG + IEC 60228 `mm²`).
- Self-contained Light Blueprint and Dark Slate interactive Twig widget (`src/templates/widget.twig` and `craft.offgridSolarSizer.render()`) with zero external API requests, zero CDNs, zero affiliate links, and zero unsolicited frontend credit links.
