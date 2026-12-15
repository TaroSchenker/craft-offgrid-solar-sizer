<?php

declare(strict_types=1);

namespace gridwright\offgridsolarsizer\variables;

use gridwright\offgridsolarsizer\services\OffGridService;
use Twig\Markup;

class OffGridVariable
{
    private OffGridService $service;

    public function __construct(?OffGridService $service = null)
    {
        $this->service = $service ?? new OffGridService();
    }

    /** @return array<string, mixed> */
    public function referenceData(): array
    {
        return $this->service->getReferenceData();
    }

    /** @return array<string, mixed> */
    public function batteryBank(
        float $dailyWh,
        float $autonomyDays = 2.0,
        string $batteryType = 'lifepo4',
        int $systemVoltage = 12,
        string $loadType = 'ac',
        float $tempDeratingFactor = 1.0
    ): array {
        return $this->service->calculateBatteryBank(
            $dailyWh,
            $autonomyDays,
            $batteryType,
            $systemVoltage,
            $loadType,
            $tempDeratingFactor
        );
    }

    /** @return array<string, mixed> */
    public function batteryRuntime(
        float $batteryAh,
        float $loadWatts,
        string $batteryType = 'lifepo4',
        int $systemVoltage = 12,
        float $inverterEfficiency = 0.90
    ): array {
        return $this->service->calculateBatteryRuntime(
            $batteryAh,
            $loadWatts,
            $batteryType,
            $systemVoltage,
            $inverterEfficiency
        );
    }

    /** @return array<string, mixed> */
    public function solarArray(
        float $dailyWh,
        float $sunHours = 5.0,
        float $systemEfficiency = 0.80,
        float $vocStc = 45.0,
        int $seriesCount = 2,
        float $minTempC = -10.0,
        float $vocTempCoeffPctPerC = -0.30
    ): array {
        return $this->service->calculateSolarArrayAndVoc(
            $dailyWh,
            $sunHours,
            $systemEfficiency,
            $vocStc,
            $seriesCount,
            $minTempC,
            $vocTempCoeffPctPerC
        );
    }

    /** @return array<string, mixed> */
    public function inverterSize(
        float $runningW,
        float $surgeFactor = 1.5,
        int $voltage = 12,
        string $inverterType = 'pure_sine'
    ): array {
        return $this->service->calculateInverterSize($runningW, $surgeFactor, $voltage, $inverterType);
    }

    /** @return array<string, mixed>|null */
    public function wireGauge(
        float $watts,
        float $voltage = 12.0,
        float $oneWayFeet = 10.0,
        float $maxDropFraction = 0.03,
        string $cableRun = 'bundled'
    ): ?array {
        return $this->service->calculateWireGauge($watts, $voltage, $oneWayFeet, $maxDropFraction, $cableRun);
    }

    /** @return array<string, mixed> */
    public function voltageDrop(
        float $wireLength,
        string $wireGauge,
        float $current,
        float $voltage = 12.0,
        string $wireMaterial = 'copper',
        string $circuitType = 'dc'
    ): array {
        return $this->service->calculateVoltageDrop($wireLength, $wireGauge, $current, $voltage, $wireMaterial, $circuitType);
    }

    /**
     * Render the self-contained 100% offline interactive calculator widget.
     *
     * @param array<string, mixed> $options
     * @return Markup|string
     */
    public function render(array $options = []): Markup|string
    {
        $html = $this->service->renderWidget($options);
        if (class_exists(Markup::class)) {
            return new Markup($html, 'UTF-8');
        }
        return $html;
    }
}
