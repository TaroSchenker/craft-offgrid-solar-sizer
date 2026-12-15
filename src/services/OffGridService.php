<?php

declare(strict_types=1);

namespace gridwright\offgridsolarsizer\services;

class OffGridService
{
    public const CONTINUOUS_FACTOR = 1.25;
    public const RATED_HOURS_PEUKERT = 20.0;
    public const STC_TEMP_C = 25.0;

    /** @var array<string, mixed>|null */
    private static ?array $dataCache = null;

    private static bool $assetsEmitted = false;

    public static function resetAssetEmitState(): void
    {
        self::$assetsEmitted = false;
    }

    /** @return array<string, mixed> */
    public function getReferenceData(?string $dataFile = null): array
    {
        if (self::$dataCache !== null && $dataFile === null) {
            return self::$dataCache;
        }

        $path = $dataFile ?? dirname(__DIR__) . '/data/gridwright-reference.json';
        if (!is_file($path) || !is_readable($path)) {
            return [];
        }

        $raw = file_get_contents($path);
        if (!is_string($raw)) {
            return [];
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            return [];
        }

        if ($dataFile === null) {
            self::$dataCache = $decoded;
        }

        return $decoded;
    }

    /** @return array<string, mixed> */
    public function calculateBatteryBank(
        float $dailyWh,
        float $autonomyDays = 2.0,
        string $batteryType = 'lifepo4',
        int $systemVoltage = 12,
        string $loadType = 'ac',
        float $tempDeratingFactor = 1.0
    ): array {
        $ref = $this->getReferenceData();
        $chem = $ref['batteryChemistries'][$batteryType] ?? ['nominalPer12V' => 12.8, 'recommendedDod' => 0.8];
        $dod = (float) $chem['recommendedDod'];
        $nominalVoltage = (float) $chem['nominalPer12V'] * ($systemVoltage / 12.0);
        $efficiency = $loadType === 'dc' ? 1.0 : (float) ($ref['inverterConstants']['pureSineEfficiency'] ?? 0.90);
        $derate = $tempDeratingFactor > 0.0 ? $tempDeratingFactor : 1.0;

        $totalWhNeeded = ($dailyWh * $autonomyDays) / $efficiency;
        $requiredWhCapacity = $totalWhNeeded / $dod / $derate;
        $requiredAh = $requiredWhCapacity / $nominalVoltage;

        $commonSizes = $ref['commonBatterySizesAh'] ?? [50, 100, 150, 200, 280, 300, 400];
        $suggestedAh = null;
        foreach ($commonSizes as $size) {
            if ($size >= $requiredAh) {
                $suggestedAh = (int) $size;
                break;
            }
        }
        if ($suggestedAh === null) {
            $suggestedAh = (int) (ceil($requiredAh / 100.0) * 100);
        }

        return [
            'nominalVoltage' => $nominalVoltage,
            'minAh'          => (int) ceil($requiredAh),
            'suggestedAh'    => $suggestedAh,
            'totalWh'        => round($suggestedAh * $nominalVoltage, 2),
            'usableWh'       => round($suggestedAh * $nominalVoltage * $dod, 2),
        ];
    }

    /** @return array<string, mixed> */
    public function calculateBatteryRuntime(
        float $batteryAh,
        float $loadWatts,
        string $batteryType = 'lifepo4',
        int $systemVoltage = 12,
        float $inverterEfficiency = 0.90
    ): array {
        $ref = $this->getReferenceData();
        $chem = $ref['batteryChemistries'][$batteryType] ?? ['nominalPer12V' => 12.8, 'recommendedDod' => 0.8, 'peukertExponent' => 1.0];
        $voltage = (float) $chem['nominalPer12V'] * ($systemVoltage / 12.0);
        $dod = (float) $chem['recommendedDod'];
        $k = (float) $chem['peukertExponent'];

        $amps = ($inverterEfficiency > 0.0 && $voltage > 0.0) ? ($loadWatts / $inverterEfficiency / $voltage) : 0.0;
        if ($amps <= 0.0 || $batteryAh <= 0.0) {
            return ['runtimeHours' => 0.0, 'amps' => 0.0, 'nominalVoltage' => $voltage];
        }

        $capFactor = min(1.0, pow($batteryAh / ($amps * self::RATED_HOURS_PEUKERT), $k - 1.0));
        $hours = ($batteryAh * $capFactor * $dod) / $amps;

        return [
            'runtimeHours'   => round($hours, 3),
            'amps'           => round($amps, 2),
            'nominalVoltage' => $voltage,
        ];
    }

    /** @return array<string, mixed> */
    public function calculateSolarArrayAndVoc(
        float $dailyWh,
        float $sunHours = 5.0,
        float $systemEfficiency = 0.80,
        float $vocStc = 45.0,
        int $seriesCount = 2,
        float $minTempC = -10.0,
        float $vocTempCoeffPctPerC = -0.30
    ): array {
        $requiredSolarWatts = ($sunHours > 0.0 && $systemEfficiency > 0.0)
            ? round($dailyWh / ($sunHours * $systemEfficiency), 2)
            : 0.0;
        $coldVoc = round(
            $vocStc * $seriesCount * (1.0 + ($vocTempCoeffPctPerC / 100.0) * ($minTempC - self::STC_TEMP_C)),
            2
        );

        return [
            'requiredSolarWatts' => $requiredSolarWatts,
            'coldVoc'            => $coldVoc,
        ];
    }

    public function fuseForCurrent(float $amps): ?float
    {
        $ref = $this->getReferenceData();
        $sizes = $ref['wireConstants']['standardFuseSizesA'] ?? [1, 2, 3, 4, 5, 6, 7.5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600];
        $needed = $amps * self::CONTINUOUS_FACTOR;
        foreach ($sizes as $size) {
            if ((float) $size >= $needed) {
                return (float) $size;
            }
        }
        return null;
    }

    /** @return array<string, mixed> */
    public function calculateInverterSize(
        float $runningW,
        float $surgeFactor = 1.5,
        int $voltage = 12,
        string $inverterType = 'pure_sine'
    ): array {
        $ref = $this->getReferenceData();
        $inv = $ref['inverterConstants'] ?? [];
        $headroom = (float) ($inv['headroomFactor'] ?? 1.25);
        $surgeMultiple = (float) ($inv['surgeMultiple'] ?? 2.0);
        $sizes = $inv['standardSizesW'] ?? [300, 500, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000];
        $eff = $inverterType === 'modified_sine'
            ? (float) ($inv['modifiedSineEfficiency'] ?? 0.85)
            : (float) ($inv['pureSineEfficiency'] ?? 0.90);

        $peakW = $runningW * max(1.0, $surgeFactor);
        $needed = max($runningW * $headroom, $peakW / $surgeMultiple);
        $minContinuousW = (int) (ceil($needed / 100.0) * 100);

        $suggestedW = null;
        foreach ($sizes as $size) {
            if ((int) $size >= $minContinuousW) {
                $suggestedW = (int) $size;
                break;
            }
        }
        if ($suggestedW === null) {
            $suggestedW = (int) (ceil($minContinuousW / 1000.0) * 1000);
        }

        $dcAmps = ($voltage > 0 && $eff > 0.0) ? ($suggestedW / ($voltage * $eff)) : 0.0;

        return [
            'peakW'          => round($peakW, 2),
            'minContinuousW' => $minContinuousW,
            'suggestedW'     => $suggestedW,
            'dcAmps'         => round($dcAmps, 2),
            'fuseA'          => $this->fuseForCurrent($dcAmps),
        ];
    }

    public function awgAreaMm2(string $gauge): float
    {
        if (preg_match('/^(\d)\/0$/', $gauge, $m)) {
            $n = 1 - (int) $m[1];
        } else {
            $n = (int) $gauge;
        }
        $diameterMm = 0.005 * pow(92.0, (36.0 - $n) / 39.0) * 25.4;
        return (M_PI / 4.0) * $diameterMm * $diameterMm;
    }

    public function iecSizeAtLeast(string $gauge): ?float
    {
        $ref = $this->getReferenceData();
        $sizes = $ref['wireConstants']['iecSizesMm2'] ?? [0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300];
        $area = $this->awgAreaMm2($gauge);
        foreach ($sizes as $size) {
            if ((float) $size >= $area) {
                return (float) $size;
            }
        }
        return null;
    }

    /** @return array<string, mixed>|null */
    public function calculateWireGauge(
        float $watts,
        float $voltage = 12.0,
        float $oneWayFeet = 10.0,
        float $maxDropFraction = 0.03,
        string $cableRun = 'bundled'
    ): ?array {
        $ref = $this->getReferenceData();
        $wire = $ref['wireConstants'] ?? [];
        $order = $wire['awgOrder'] ?? [];
        $resTable = $wire['resistanceOhmsPer1000Ft75C'] ?? [];
        $ampTable = $wire['copperAmpacity75C'][$cableRun] ?? [];

        $amps = $voltage > 0.0 ? ($watts / $voltage) : 0.0;
        $allowedDrop = $voltage * $maxDropFraction;
        $neededAmpacity = $amps * self::CONTINUOUS_FACTOR;

        $selected = null;
        $dropGauge = null;
        foreach ($order as $g) {
            $rPerFt = ((float) ($resTable[$g]['copper'] ?? 0.0)) / 1000.0;
            $drop = 2.0 * $oneWayFeet * $amps * $rPerFt;
            $passesDrop = $drop <= $allowedDrop;
            $passesAmp = ((float) ($ampTable[$g] ?? 0.0)) >= $neededAmpacity;
            if ($passesDrop && $dropGauge === null) {
                $dropGauge = (string) $g;
            }
            if ($passesDrop && $passesAmp && $selected === null) {
                $selected = (string) $g;
            }
        }

        if ($selected === null) {
            return null;
        }

        $dropVolts = 2.0 * $oneWayFeet * $amps * (((float) $resTable[$selected]['copper']) / 1000.0);

        return [
            'gauge'       => $selected,
            'limitedBy'   => $dropGauge === $selected ? 'voltage drop' : 'ampacity',
            'dropVolts'   => round($dropVolts, 3),
            'dropPercent' => round(($dropVolts / $voltage) * 100.0, 2),
            'ampacity'    => (int) $ampTable[$selected],
            'iecMm2'      => $this->iecSizeAtLeast($selected),
            'fuseA'       => $this->fuseForCurrent($amps),
        ];
    }

    /** @return array<string, mixed> */
    public function calculateVoltageDrop(
        float $wireLength,
        string $wireGauge,
        float $current,
        float $voltage = 12.0,
        string $wireMaterial = 'copper',
        string $circuitType = 'dc'
    ): array {
        $ref = $this->getReferenceData();
        $entry = $ref['wireConstants']['resistanceOhmsPer1000Ft75C'][$wireGauge] ?? null;
        if (!is_array($entry) || !isset($entry[$wireMaterial])) {
            return ['voltageDrop' => 0.0, 'voltageDropPercent' => 0.0, 'voltageAtLoad' => $voltage, 'powerLoss' => 0.0];
        }

        $rPerFt = ((float) $entry[$wireMaterial]) / 1000.0;
        $mult = $circuitType === 'ac_three' ? sqrt(3.0) : 2.0;
        $vDrop = $mult * $wireLength * $current * $rPerFt;
        $vDropPct = $voltage > 0.0 ? ($vDrop / $voltage) * 100.0 : 0.0;
        $vLoad = max(0.0, $voltage - $vDrop);
        $pLoss = ($circuitType === 'ac_three' ? sqrt(3.0) : 1.0) * $vDrop * $current;

        return [
            'voltageDrop'        => round($vDrop, 3),
            'voltageDropPercent' => round($vDropPct, 2),
            'voltageAtLoad'      => round($vLoad, 3),
            'powerLoss'          => round($pLoss, 2),
        ];
    }

    /**
     * Render the 100% offline interactive calculator widget with zero outbound links.
     *
     * @param array<string, mixed> $options
     */
    public function renderWidget(array $options = []): string
    {
        $ref = $this->getReferenceData();
        if (empty($ref['batteryChemistries'])) {
            return '';
        }

        $defaultTab = (string) ($options['defaultTab'] ?? 'battery');
        if (!in_array($defaultTab, ['loads', 'solar', 'battery', 'inverter', 'wire'], true)) {
            $defaultTab = 'battery';
        }

        $defaultVoltage = (string) ($options['defaultVoltage'] ?? '12');
        if (!in_array($defaultVoltage, ['12', '24', '48'], true)) {
            $defaultVoltage = '12';
        }

        $defaultChemistry = (string) ($options['defaultChemistry'] ?? 'lifepo4');
        if (!in_array($defaultChemistry, ['lifepo4', 'agm', 'lead_acid'], true)) {
            $defaultChemistry = 'lifepo4';
        }

        $theme = (string) ($options['theme'] ?? 'blueprint');
        $themeClass = $theme === 'slate' ? 'gwcr-theme-slate' : 'gwcr-theme-blueprint';

        $title = trim((string) ($options['title'] ?? 'Off-Grid Solar & Battery Sizer'));
        if ($title === '') {
            $title = 'Off-Grid Solar & Battery Sizer';
        }

        $esc = static fn (string $v): string => htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');

        $catalogJson = json_encode(
            $ref,
            JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_UNICODE
        );
        if (!is_string($catalogJson)) {
            $catalogJson = '{}';
        }

        $tabs = [
            'loads'    => 'Load Audit',
            'solar'    => 'Solar & MPPT',
            'battery'  => 'Battery Bank',
            'inverter' => 'Inverter',
            'wire'     => 'Wire & Drop',
        ];

        $out = '';
        if (!self::$assetsEmitted) {
            $cssPath = dirname(__DIR__) . '/resources/widget.css';
            $css = is_file($cssPath) ? (string) file_get_contents($cssPath) : '';
            if ($css !== '') {
                $out .= '<style data-gwcr-styles="1">' . $css . '</style>';
            }
        }

        $out .= '<section class="gwcr-widget ' . $esc($themeClass) . '"'
            . ' data-gwcr-widget="1"'
            . ' data-default-tab="' . $esc($defaultTab) . '"'
            . ' data-default-voltage="' . $esc($defaultVoltage) . '"'
            . ' data-default-chemistry="' . $esc($defaultChemistry) . '"'
            . ' aria-label="' . $esc($title) . '">';

        $out .= '<div class="gwcr-header">'
            . '<div class="gwcr-header-text">'
            . '<h3 class="gwcr-title">' . $esc($title) . '</h3>'
            . '<p class="gwcr-subtitle">100% offline engineering calculator for daily load audits, solar array &amp; MPPT cold Voc, battery banks, inverters, and DC/AC wire sizing.</p>'
            . '</div>'
            . '<div class="gwcr-tabs" role="tablist" aria-label="Off-grid calculator sections">';

        foreach ($tabs as $tabKey => $tabLabel) {
            $active = $tabKey === $defaultTab;
            $out .= '<button type="button" role="tab" class="gwcr-tab' . ($active ? ' is-active' : '') . '"'
                . ' data-gwcr-select-tab="' . $esc($tabKey) . '"'
                . ' aria-selected="' . ($active ? 'true' : 'false') . '">'
                . $esc($tabLabel) . '</button>';
        }

        $out .= '</div></div>';
        $out .= '<div class="gwcr-stage" data-gwcr-stage="1" aria-live="polite">'
            . '<div class="gwcr-noscript"><p>Offline reference constants bundled locally: LiFePO4 12.8V nominal (80% DoD, Peukert 1.0), AGM/Lead Acid 12.0V nominal (50% DoD, Peukert 1.15), pure sine inverter 90% efficiency, NEC 75&deg;C wire resistance and ampacity tables.</p></div>'
            . '</div>';
        $out .= '<p class="gwcr-disclaimer">Preliminary planning estimates only. Calculations do not replace NEC/IEC code verification, licensed electrical engineering sign-off, or local AHJ (Authority Having Jurisdiction) inspection.</p>';
        $out .= '<script type="application/json" data-gwcr-catalog>' . $catalogJson . '</script>';
        $out .= '</section>';

        if (!self::$assetsEmitted) {
            $jsPath = dirname(__DIR__) . '/resources/widget.js';
            $js = is_file($jsPath) ? (string) file_get_contents($jsPath) : '';
            if ($js !== '') {
                $out .= '<script data-gwcr-script="1">' . $js . '</script>';
            }
            self::$assetsEmitted = true;
        }

        return $out;
    }
}
