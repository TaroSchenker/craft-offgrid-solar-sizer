<?php

declare(strict_types=1);

namespace gridwright\offgridsolarsizer;

use Craft;
use craft\base\Plugin as BasePlugin;
use craft\events\RegisterTemplateRootsEvent;
use craft\web\View;
use craft\web\twig\variables\CraftVariable;
use gridwright\offgridsolarsizer\services\OffGridService;
use gridwright\offgridsolarsizer\twigextensions\OffGridTwigExtension;
use gridwright\offgridsolarsizer\variables\OffGridVariable;
use yii\base\Event;

/**
 * Off-Grid Solar & Battery Sizer plugin for Craft CMS 4 & 5.
 *
 * Registers the `craft.offgridSolarSizer` Twig variable, companion `gw_*`
 * Twig functions, and the `offgrid-solar-sizer/widget` site template backed
 * by locally bundled offline electrical engineering reference tables.
 */
class Plugin extends BasePlugin
{
    public string $schemaVersion = '1.0.0';

    public bool $hasCpSettings = false;

    public bool $hasCpSection = false;

    public static ?self $plugin = null;

    public function init(): void
    {
        parent::init();
        self::$plugin = $this;

        $this->setComponents([
            'offgrid' => OffGridService::class,
        ]);

        Event::on(
            CraftVariable::class,
            CraftVariable::EVENT_INIT,
            static function (Event $event): void {
                /** @var CraftVariable $variable */
                $variable = $event->sender;
                $variable->set('offgridSolarSizer', OffGridVariable::class);
            }
        );

        Event::on(
            View::class,
            View::EVENT_REGISTER_SITE_TEMPLATE_ROOTS,
            function (RegisterTemplateRootsEvent $event): void {
                $event->roots['offgrid-solar-sizer'] = $this->getBasePath() . DIRECTORY_SEPARATOR . 'templates';
            }
        );

        Craft::$app->view->registerTwigExtension(new OffGridTwigExtension());
    }

    public function getOffGrid(): OffGridService
    {
        /** @var OffGridService $service */
        $service = $this->get('offgrid');
        return $service;
    }
}
