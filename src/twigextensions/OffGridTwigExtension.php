<?php

declare(strict_types=1);

namespace gridwright\offgridsolarsizer\twigextensions;

use gridwright\offgridsolarsizer\services\OffGridService;
use Twig\Extension\AbstractExtension;
use Twig\TwigFunction;

class OffGridTwigExtension extends AbstractExtension
{
    private OffGridService $service;

    public function __construct(?OffGridService $service = null)
    {
        $this->service = $service ?? new OffGridService();
    }

    public function getName(): string
    {
        return 'GridWright Off-Grid Solar Sizer';
    }

    /**
     * @return array<int, TwigFunction>
     */
    public function getFunctions(): array
    {
        return [
            new TwigFunction('gw_battery_bank', [$this->service, 'calculateBatteryBank']),
            new TwigFunction('gw_battery_runtime', [$this->service, 'calculateBatteryRuntime']),
            new TwigFunction('gw_solar_array', [$this->service, 'calculateSolarArrayAndVoc']),
            new TwigFunction('gw_inverter_size', [$this->service, 'calculateInverterSize']),
            new TwigFunction('gw_wire_gauge', [$this->service, 'calculateWireGauge']),
            new TwigFunction('gw_voltage_drop', [$this->service, 'calculateVoltageDrop']),
            new TwigFunction('gw_offgrid_widget', [$this->service, 'renderWidget'], ['is_safe' => ['html']]),
        ];
    }
}
