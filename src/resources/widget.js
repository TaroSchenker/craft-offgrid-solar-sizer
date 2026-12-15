/* Off-Grid Solar & Battery Sizer — 100% offline deterministic calculation engine */
( function () {
	'use strict';

	function getRef( root ) {
		var el = root && root.querySelector( "[data-gwcr-catalog]" );
		if ( ! el ) { return {}; }
		try { return JSON.parse( el.textContent || "{}" ); } catch ( e ) { return {}; }
	}

	function escapeHtml( value ) {
		return String( value )
			.replace( /&/g, '&amp;' )
			.replace( /</g, '&lt;' )
			.replace( />/g, '&gt;' )
			.replace( /"/g, '&quot;' )
			.replace( /'/g, '&#39;' );
	}

	function parsePositive( value, fallback ) {
		var n = parseFloat( value );
		return isFinite( n ) && n > 0 ? n : fallback;
	}

	function parseNumber( value, fallback ) {
		var n = parseFloat( value );
		return isFinite( n ) ? n : fallback;
	}

	function formatNum( value, decimals ) {
		if ( ! isFinite( value ) ) {
			return '—';
		}
		var fixed = Number( value ).toFixed( decimals );
		if ( decimals > 0 ) {
			fixed = fixed.replace( /\.?0+$/, '' );
		}
		return fixed;
	}

	function getBatteryNominalVoltage( ref, batteryType, systemVoltage ) {
		var chem = ( ref.batteryChemistries && ref.batteryChemistries[ batteryType ] ) || {
			nominalPer12V: batteryType === 'lifepo4' ? 12.8 : 12.0,
		};
		return chem.nominalPer12V * ( systemVoltage / 12 );
	}

	function getDefaultDod( ref, batteryType ) {
		var chem = ref.batteryChemistries && ref.batteryChemistries[ batteryType ];
		if ( chem && typeof chem.recommendedDod === 'number' ) {
			return chem.recommendedDod;
		}
		return batteryType === 'lifepo4' ? 0.8 : 0.5;
	}

	function getPeukert( ref, batteryType ) {
		var chem = ref.batteryChemistries && ref.batteryChemistries[ batteryType ];
		if ( chem && typeof chem.peukertExponent === 'number' ) {
			return chem.peukertExponent;
		}
		return batteryType === 'lifepo4' ? 1.0 : 1.15;
	}

	function capacityAtCurrent( ref, batteryAh, amps, batteryType ) {
		if ( amps <= 0 ) {
			return 1;
		}
		var k = getPeukert( ref, batteryType );
		var ratedHours = ( ref.wireConstants && ref.wireConstants.ratedHoursPeukert ) || 20;
		return Math.min( 1, Math.pow( batteryAh / ( amps * ratedHours ), k - 1 ) );
	}

	function calculateBatteryBank( ref, params ) {
		var dod = getDefaultDod( ref, params.batteryType );
		var nominalVoltage = getBatteryNominalVoltage( ref, params.batteryType, params.systemVoltage );
		var invEff = ( ref.inverterConstants && ref.inverterConstants.pureSineEfficiency ) || 0.9;
		var efficiency = params.loadType === 'dc' ? 1.0 : invEff;
		var tempFactor = params.tempDeratingFactor > 0 ? params.tempDeratingFactor : 1.0;

		var totalWhNeeded = ( params.dailyWh * params.autonomyDays ) / efficiency;
		var requiredWhCapacity = totalWhNeeded / dod / tempFactor;
		var requiredAh = requiredWhCapacity / nominalVoltage;

		var commonSizes = ref.commonBatterySizesAh || [ 50, 100, 150, 200, 280, 300, 400 ];
		var suggestedAh = null;
		for ( var i = 0; i < commonSizes.length; i++ ) {
			if ( commonSizes[ i ] >= requiredAh ) {
				suggestedAh = commonSizes[ i ];
				break;
			}
		}
		if ( suggestedAh === null ) {
			suggestedAh = Math.ceil( requiredAh / 100 ) * 100;
		}

		return {
			nominalVoltage: nominalVoltage,
			dod: dod,
			minAh: Math.ceil( requiredAh ),
			suggestedAh: suggestedAh,
			totalWh: Math.round( suggestedAh * nominalVoltage * 100 ) / 100,
			usableWh: Math.round( suggestedAh * nominalVoltage * dod * 100 ) / 100,
		};
	}

	function calculateBatteryRuntime( ref, params ) {
		var voltage = getBatteryNominalVoltage( ref, params.batteryType, params.systemVoltage );
		var dod = getDefaultDod( ref, params.batteryType );
		var invEff = params.inverterEfficiency > 0 ? params.inverterEfficiency : 0.9;
		var amps = params.loadWatts / invEff / voltage;
		if ( amps <= 0 || params.batteryAh <= 0 ) {
			return { runtimeHours: 0, amps: 0, nominalVoltage: voltage };
		}
		var capFactor = capacityAtCurrent( ref, params.batteryAh, amps, params.batteryType );
		var hours = ( params.batteryAh * capFactor * dod ) / amps;
		return {
			runtimeHours: Math.round( hours * 1000 ) / 1000,
			amps: Math.round( amps * 100 ) / 100,
			nominalVoltage: voltage,
			peukertFactor: capFactor,
		};
	}

	function calculateSolarAndVoc( ref, params ) {
		var solar = ref.solarConstants || {};
		var stcTempC = typeof solar.stcTempC === 'number' ? solar.stcTempC : 25.0;
		var panelDerate = typeof solar.panelDerateNrelPvWatts === 'number' ? solar.panelDerateNrelPvWatts : 0.86;
		var mpptEff = typeof solar.mpptEfficiency === 'number' ? solar.mpptEfficiency : 0.95;
		var ratings = solar.mpptRatingsV || [ 75, 100, 150, 250, 450, 600 ];

		var requiredSolarWatts = params.sunHours > 0 && params.systemEfficiency > 0
			? params.dailyWh / ( params.sunHours * params.systemEfficiency )
			: Infinity;
		var coldVoc = params.vocStc * params.seriesCount * ( 1 + ( params.vocTempCoeffPctPerC / 100 ) * ( params.minTempC - stcTempC ) );

		var mpptRating = null;
		for ( var i = 0; i < ratings.length; i++ ) {
			if ( ratings[ i ] >= coldVoc ) {
				mpptRating = ratings[ i ];
				break;
			}
		}

		var dailyStoredWh = isFinite( requiredSolarWatts )
			? requiredSolarWatts * panelDerate * mpptEff * params.sunHours * 0.95
			: 0;

		return {
			requiredSolarWatts: Math.round( requiredSolarWatts * 100 ) / 100,
			coldVoc: Math.round( coldVoc * 100 ) / 100,
			mpptRatingV: mpptRating,
			tightMargin: mpptRating !== null && coldVoc / mpptRating >= 0.95,
			dailyStoredWh: Math.round( dailyStoredWh ),
		};
	}

	function fuseForCurrent( ref, amps ) {
		var wire = ref.wireConstants || {};
		var continuousFactor = wire.continuousFactor || 1.25;
		var sizes = wire.standardFuseSizesA || [ 1, 2, 3, 4, 5, 6, 7.5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600 ];
		var needed = amps * continuousFactor;
		for ( var i = 0; i < sizes.length; i++ ) {
			if ( sizes[ i ] >= needed ) {
				return sizes[ i ];
			}
		}
		return null;
	}

	function calculateInverter( ref, params ) {
		var inv = ref.inverterConstants || {};
		var headroom = inv.headroomFactor || 1.25;
		var surgeMult = inv.surgeMultiple || 2.0;
		var sizes = inv.standardSizesW || [ 300, 500, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000 ];
		var eff = params.inverterType === 'modified_sine'
			? ( inv.modifiedSineEfficiency || 0.85 )
			: ( inv.pureSineEfficiency || 0.9 );

		var peakW = params.runningW * Math.max( 1, params.surgeFactor );
		var needed = Math.max( params.runningW * headroom, peakW / surgeMult );
		var minContinuousW = Math.ceil( needed / 100 ) * 100;

		var suggestedW = null;
		for ( var i = 0; i < sizes.length; i++ ) {
			if ( sizes[ i ] >= minContinuousW ) {
				suggestedW = sizes[ i ];
				break;
			}
		}
		if ( suggestedW === null ) {
			suggestedW = Math.ceil( minContinuousW / 1000 ) * 1000;
		}

		var dcAmps = params.voltage > 0 && eff > 0 ? suggestedW / ( params.voltage * eff ) : 0;
		var fuseA = fuseForCurrent( ref, dcAmps );

		return {
			peakW: Math.round( peakW * 100 ) / 100,
			minContinuousW: minContinuousW,
			suggestedW: suggestedW,
			dcAmps: Math.round( dcAmps * 100 ) / 100,
			fuseA: fuseA,
			efficiency: eff,
		};
	}

	function gaugeNumber( gauge ) {
		var m = String( gauge ).match( /^(\d)\/0$/ );
		return m ? 1 - Number( m[ 1 ] ) : Number( gauge );
	}

	function awgAreaMm2( gauge ) {
		var dMm = 0.005 * Math.pow( 92, ( 36 - gaugeNumber( gauge ) ) / 39 ) * 25.4;
		return ( Math.PI / 4 ) * dMm * dMm;
	}

	function iecSizeAtLeast( ref, gauge ) {
		var sizes = ( ref.wireConstants && ref.wireConstants.iecSizesMm2 ) || [ 0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300 ];
		var area = awgAreaMm2( gauge );
		for ( var i = 0; i < sizes.length; i++ ) {
			if ( sizes[ i ] >= area ) {
				return sizes[ i ];
			}
		}
		return null;
	}

	function calculateWireGauge( ref, params ) {
		var wire = ref.wireConstants || {};
		var order = wire.awgOrder || [];
		var resTable = wire.resistanceOhmsPer1000Ft75C || {};
		var ampTable = ( wire.copperAmpacity75C && wire.copperAmpacity75C[ params.cableRun ] ) || {};
		var continuousFactor = wire.continuousFactor || 1.25;
		var metresPerFoot = wire.metresPerFoot || 0.3048;

		var oneWayFeet = params.lengthUnit === 'metres' ? params.oneWayLength / metresPerFoot : params.oneWayLength;
		var amps = params.voltage > 0 ? params.watts / params.voltage : 0;
		var allowedDrop = params.voltage * params.maxDropFraction;
		var neededAmpacity = amps * continuousFactor;

		function dropFor( g ) {
			var r = resTable[ g ] ? resTable[ g ].copper / 1000 : 0;
			return 2 * oneWayFeet * amps * r;
		}

		var selected = null;
		var dropGauge = null;
		for ( var i = 0; i < order.length; i++ ) {
			var g = order[ i ];
			var passesDrop = dropFor( g ) <= allowedDrop;
			var passesAmp = ( ampTable[ g ] || 0 ) >= neededAmpacity;
			if ( passesDrop && dropGauge === null ) {
				dropGauge = g;
			}
			if ( passesDrop && passesAmp && selected === null ) {
				selected = g;
			}
		}

		var fuseA = fuseForCurrent( ref, amps );
		if ( selected === null ) {
			return {
				exceeds40: true,
				amps: Math.round( amps * 100 ) / 100,
				fuseA: fuseA,
			};
		}

		var dropVolts = dropFor( selected );
		var area = awgAreaMm2( selected );
		return {
			exceeds40: false,
			amps: Math.round( amps * 100 ) / 100,
			gauge: selected,
			limitedBy: dropGauge === selected ? 'voltage drop' : 'ampacity',
			dropVolts: Math.round( dropVolts * 1000 ) / 1000,
			dropPercent: Math.round( ( dropVolts / params.voltage ) * 100 * 100 ) / 100,
			ampacity: ampTable[ selected ],
			areaMm2: Math.round( area * 10 ) / 10,
			iecMm2: iecSizeAtLeast( ref, selected ),
			fuseA: fuseA,
		};
	}

	function calculateVoltageDrop( ref, params ) {
		var wire = ref.wireConstants || {};
		var resTable = wire.resistanceOhmsPer1000Ft75C || {};
		var metresPerFoot = wire.metresPerFoot || 0.3048;
		var entry = resTable[ params.wireGauge ];
		if ( ! entry ) {
			return { voltageDrop: 0, voltageDropPercent: 0, voltageAtLoad: params.voltage, powerLoss: 0 };
		}

		var lengthFt = params.lengthUnit === 'metres' ? params.wireLength / metresPerFoot : params.wireLength;
		var rPerFt = entry[ params.wireMaterial ] / 1000;
		var mult = params.circuitType === 'ac_three' ? Math.sqrt( 3 ) : 2;
		var vDrop = mult * lengthFt * params.current * rPerFt;
		var vDropPct = params.voltage > 0 ? ( vDrop / params.voltage ) * 100 : 0;
		var vLoad = Math.max( 0, params.voltage - vDrop );
		var pLoss = ( params.circuitType === 'ac_three' ? Math.sqrt( 3 ) : 1 ) * vDrop * params.current;

		return {
			voltageDrop: Math.round( vDrop * 1000 ) / 1000,
			voltageDropPercent: Math.round( vDropPct * 100 ) / 100,
			voltageAtLoad: Math.round( vLoad * 1000 ) / 1000,
			powerLoss: Math.round( pLoss * 100 ) / 100,
		};
	}

	function initWidget( root ) {
		if ( root.getAttribute( 'data-gwcr-init' ) === '1' ) {
			return;
		}
		root.setAttribute( 'data-gwcr-init', '1' );

		var ref = getRef( root );
		var stage = root.querySelector( '[data-gwcr-stage]' );
		if ( ! stage ) {
			return;
		}

		var defaultVoltage = parseInt( root.getAttribute( 'data-default-voltage' ) || '12', 10 );
		if ( [ 12, 24, 48 ].indexOf( defaultVoltage ) === -1 ) {
			defaultVoltage = 12;
		}
		var defaultChem = root.getAttribute( 'data-default-chemistry' ) || 'lifepo4';
		if ( [ 'lifepo4', 'agm', 'lead_acid' ].indexOf( defaultChem ) === -1 ) {
			defaultChem = 'lifepo4';
		}

		var defaultLoads = ( ref.defaultLoadPreset || [
			{ name: 'LED Lighting', watts: 30, hours: 5, qty: 1, loadType: 'dc' },
			{ name: '12V Compressor Fridge', watts: 45, hours: 10, qty: 1, loadType: 'dc' },
			{ name: 'Laptop & Router', watts: 50, hours: 8, qty: 1, loadType: 'ac' },
		] ).map( function ( item ) {
			return {
				name: item.name,
				watts: item.watts,
				hours: item.hours,
				qty: item.qty,
				loadType: item.loadType,
			};
		} );

		var state = {
			tab: root.getAttribute( 'data-default-tab' ) || 'battery',
			loads: defaultLoads,
			newLoad: { name: 'Water Pump', watts: 60, hours: 1, qty: 1, loadType: 'dc' },
			solar: {
				dailyWh: 1000,
				sunHours: 5,
				systemEfficiency: 0.8,
				vocStc: 45.0,
				seriesCount: 2,
				minTempC: -10,
				vocTempCoeffPctPerC: -0.3,
			},
			battery: {
				dailyWh: 1000,
				autonomyDays: 2,
				batteryType: defaultChem,
				systemVoltage: defaultVoltage,
				loadType: 'ac',
				tempDeratingFactor: 1.0,
				runtimeAh: 100,
				runtimeLoadW: 100,
				runtimeInvEff: 0.9,
			},
			inverter: {
				runningW: 500,
				surgeFactor: 1.5,
				voltage: defaultVoltage,
				inverterType: 'pure_sine',
			},
			wire: {
				watts: 600,
				voltage: defaultVoltage,
				oneWayLength: 10,
				lengthUnit: 'feet',
				maxDropFraction: 0.03,
				cableRun: 'bundled',
				vdLength: 25,
				vdLengthUnit: 'feet',
				vdGauge: '10',
				vdCurrent: 20,
				vdVoltage: defaultVoltage,
				vdMaterial: 'copper',
				vdCircuit: 'dc',
			},
		};

		var tabButtons = root.querySelectorAll( '[data-gwcr-select-tab]' );
		for ( var t = 0; t < tabButtons.length; t++ ) {
			tabButtons[ t ].addEventListener( 'click', function ( event ) {
				var next = event.currentTarget.getAttribute( 'data-gwcr-select-tab' );
				if ( next ) {
					state.tab = next;
					updateTabs();
					renderStage();
				}
			} );
		}

		function updateTabs() {
			for ( var i = 0; i < tabButtons.length; i++ ) {
				var btn = tabButtons[ i ];
				var isActive = btn.getAttribute( 'data-gwcr-select-tab' ) === state.tab;
				btn.classList.toggle( 'is-active', isActive );
				btn.setAttribute( 'aria-selected', isActive ? 'true' : 'false' );
			}
		}

		function renderLoads() {
			var totalWh = 0;
			var acWh = 0;
			var dcWh = 0;
			var totalW = 0;
			var rowsHtml = '';

			for ( var i = 0; i < state.loads.length; i++ ) {
				var item = state.loads[ i ];
				var itemWh = Math.round( item.watts * item.hours * item.qty * 10 ) / 10;
				totalWh += itemWh;
				totalW += item.watts * item.qty;
				if ( item.loadType === 'ac' ) {
					acWh += itemWh;
				} else {
					dcWh += itemWh;
				}
				rowsHtml += '<tr>' +
					'<td>' + escapeHtml( item.name ) + '</td>' +
					'<td class="is-mono">' + escapeHtml( item.loadType.toUpperCase() ) + '</td>' +
					'<td class="is-mono">' + escapeHtml( formatNum( item.watts, 1 ) ) + ' W</td>' +
					'<td class="is-mono">' + escapeHtml( formatNum( item.hours, 2 ) ) + ' h</td>' +
					'<td class="is-mono">' + escapeHtml( String( item.qty ) ) + '</td>' +
					'<td class="is-mono"><strong>' + escapeHtml( formatNum( itemWh, 1 ) ) + ' Wh</strong></td>' +
					'<td><button type="button" class="gwcr-btn-remove" data-gwcr-remove-load="' + i + '" aria-label="Remove load">Remove</button></td>' +
				'</tr>';
			}

			stage.innerHTML =
				'<h4 class="gwcr-section-title">Daily Off-Grid Load Audit</h4>' +
				'<div class="gwcr-metrics">' +
					'<div class="gwcr-metric-card is-primary"><span class="gwcr-metric-label">Total Daily Energy</span><strong class="gwcr-metric-value" data-gwcr-out="loads-total-wh">' + escapeHtml( formatNum( totalWh, 1 ) ) + ' Wh</strong><span class="gwcr-metric-note">AC: ' + escapeHtml( formatNum( acWh, 1 ) ) + ' Wh / DC: ' + escapeHtml( formatNum( dcWh, 1 ) ) + ' Wh</span></div>' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Connected Peak</span><strong class="gwcr-metric-value" data-gwcr-out="loads-total-w">' + escapeHtml( formatNum( totalW, 1 ) ) + ' W</strong><span class="gwcr-metric-note">If all listed loads run at once</span></div>' +
				'</div>' +
				'<div class="gwcr-table-wrap"><table class="gwcr-table"><thead><tr><th>Appliance</th><th>Type</th><th>Watts</th><th>Hrs/Day</th><th>Qty</th><th>Daily Wh</th><th></th></tr></thead><tbody>' +
				( rowsHtml || '<tr><td colspan="7">No appliances listed. Add one below.</td></tr>' ) +
				'</tbody></table></div>' +
				'<div class="gwcr-form-grid">' +
					'<div class="gwcr-field"><label>Appliance Name</label><input type="text" data-gwcr-bind="newLoad.name" value="' + escapeHtml( state.newLoad.name ) + '"></div>' +
					'<div class="gwcr-field"><label>Watts (W)</label><input type="number" min="1" step="1" data-gwcr-bind="newLoad.watts" value="' + escapeHtml( state.newLoad.watts ) + '"></div>' +
					'<div class="gwcr-field"><label>Hours / Day</label><input type="number" min="0.1" max="24" step="0.1" data-gwcr-bind="newLoad.hours" value="' + escapeHtml( state.newLoad.hours ) + '"></div>' +
					'<div class="gwcr-field"><label>Quantity</label><input type="number" min="1" step="1" data-gwcr-bind="newLoad.qty" value="' + escapeHtml( state.newLoad.qty ) + '"></div>' +
					'<div class="gwcr-field"><label>Load Type</label><select data-gwcr-bind="newLoad.loadType">' +
						'<option value="dc"' + ( state.newLoad.loadType === 'dc' ? ' selected' : '' ) + '>DC Direct</option>' +
						'<option value="ac"' + ( state.newLoad.loadType === 'ac' ? ' selected' : '' ) + '>AC (Inverter)</option>' +
					'</select></div>' +
				'</div>' +
				'<div class="gwcr-actions">' +
					'<button type="button" class="gwcr-btn" data-gwcr-add-load="1">Add Appliance</button>' +
					'<button type="button" class="gwcr-btn gwcr-btn-secondary" data-gwcr-sync-wh="' + escapeHtml( totalWh ) + '">Apply ' + escapeHtml( formatNum( totalWh, 0 ) ) + ' Wh to Battery &amp; Solar</button>' +
				'</div>';

			bindInputs( stage );

			var removeBtns = stage.querySelectorAll( '[data-gwcr-remove-load]' );
			for ( var r = 0; r < removeBtns.length; r++ ) {
				removeBtns[ r ].addEventListener( 'click', function ( ev ) {
					var idx = parseInt( ev.currentTarget.getAttribute( 'data-gwcr-remove-load' ), 10 );
					if ( ! isNaN( idx ) ) {
						state.loads.splice( idx, 1 );
						renderLoads();
					}
				} );
			}

			var addBtn = stage.querySelector( '[data-gwcr-add-load]' );
			if ( addBtn ) {
				addBtn.addEventListener( 'click', function () {
					var name = String( state.newLoad.name || '' ).trim() || 'Appliance';
					var watts = parsePositive( state.newLoad.watts, 50 );
					var hours = parsePositive( state.newLoad.hours, 1 );
					var qty = Math.max( 1, Math.round( parsePositive( state.newLoad.qty, 1 ) ) );
					state.loads.push( {
						name: name,
						watts: watts,
						hours: Math.min( 24, hours ),
						qty: qty,
						loadType: state.newLoad.loadType === 'ac' ? 'ac' : 'dc',
					} );
					renderLoads();
				} );
			}

			var syncBtn = stage.querySelector( '[data-gwcr-sync-wh]' );
			if ( syncBtn ) {
				syncBtn.addEventListener( 'click', function ( ev ) {
					var wh = parsePositive( ev.currentTarget.getAttribute( 'data-gwcr-sync-wh' ), 1000 );
					state.battery.dailyWh = wh;
					state.solar.dailyWh = wh;
					state.tab = 'battery';
					updateTabs();
					renderStage();
				} );
			}
		}

		function renderSolar() {
			var res = calculateSolarAndVoc( ref, state.solar );
			var mpptText = res.mpptRatingV ? ( res.mpptRatingV + 'V MPPT' ) : '> 600V (Reduce series)';

			stage.innerHTML =
				'<h4 class="gwcr-section-title">Solar Array &amp; MPPT Cold Voc Sizer</h4>' +
				'<div class="gwcr-form-grid">' +
					'<div class="gwcr-field"><label>Daily Energy Need (Wh)</label><input type="number" min="10" step="10" data-gwcr-bind="solar.dailyWh" value="' + escapeHtml( state.solar.dailyWh ) + '"></div>' +
					'<div class="gwcr-field"><label>Peak Sun Hours (h/day)</label><input type="number" min="0.5" max="12" step="0.1" data-gwcr-bind="solar.sunHours" value="' + escapeHtml( state.solar.sunHours ) + '"></div>' +
					'<div class="gwcr-field"><label>System Efficiency (0.50–0.95)</label><input type="number" min="0.5" max="0.95" step="0.01" data-gwcr-bind="solar.systemEfficiency" value="' + escapeHtml( state.solar.systemEfficiency ) + '"></div>' +
					'<div class="gwcr-field"><label>Panel Voc @ STC 25°C (V)</label><input type="number" min="10" max="120" step="0.1" data-gwcr-bind="solar.vocStc" value="' + escapeHtml( state.solar.vocStc ) + '"></div>' +
					'<div class="gwcr-field"><label>Panels in Series</label><input type="number" min="1" max="20" step="1" data-gwcr-bind="solar.seriesCount" value="' + escapeHtml( state.solar.seriesCount ) + '"></div>' +
					'<div class="gwcr-field"><label>Lowest Ambient Temp (°C)</label><input type="number" min="-50" max="30" step="1" data-gwcr-bind="solar.minTempC" value="' + escapeHtml( state.solar.minTempC ) + '"></div>' +
					'<div class="gwcr-field"><label>Voc Temp Coeff (%/°C)</label><input type="number" min="-0.6" max="-0.1" step="0.01" data-gwcr-bind="solar.vocTempCoeffPctPerC" value="' + escapeHtml( state.solar.vocTempCoeffPctPerC ) + '"></div>' +
				'</div>' +
				'<div class="gwcr-metrics">' +
					'<div class="gwcr-metric-card is-primary"><span class="gwcr-metric-label">Required Solar Array</span><strong class="gwcr-metric-value" data-gwcr-out="solar-watts">' + escapeHtml( formatNum( res.requiredSolarWatts, 1 ) ) + ' W</strong><span class="gwcr-metric-note">dailyWh / (sunHours × eff)</span></div>' +
					'<div class="gwcr-metric-card is-amber"><span class="gwcr-metric-label">Cold-Weather String Voc</span><strong class="gwcr-metric-value" data-gwcr-out="solar-cold-voc">' + escapeHtml( formatNum( res.coldVoc, 2 ) ) + ' V</strong><span class="gwcr-metric-note">At ' + escapeHtml( formatNum( state.solar.minTempC, 1 ) ) + '°C ambient</span></div>' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Min MPPT Voltage Class</span><strong class="gwcr-metric-value" data-gwcr-out="solar-mppt">' + escapeHtml( mpptText ) + '</strong><span class="gwcr-metric-note">Must exceed Cold Voc</span></div>' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Est. Daily Stored (LiFePO4)</span><strong class="gwcr-metric-value" data-gwcr-out="solar-stored">' + escapeHtml( formatNum( res.dailyStoredWh, 0 ) ) + ' Wh</strong><span class="gwcr-metric-note">NREL 0.86 × 0.95 MPPT × 0.95 chg</span></div>' +
				'</div>' +
				( res.tightMargin ? '<p class="gwcr-callout">Cold Voc (' + escapeHtml( formatNum( res.coldVoc, 2 ) ) + ' V) is within 5% of a ' + escapeHtml( String( res.mpptRatingV ) ) + 'V MPPT input limit. Consider stepping up to the next controller voltage rating for cold-snap safety margin.</p>' : '' );

			bindInputs( stage );
		}

		function renderBattery() {
			var bank = calculateBatteryBank( ref, state.battery );
			var rt = calculateBatteryRuntime( ref, {
				batteryAh: state.battery.runtimeAh,
				loadWatts: state.battery.runtimeLoadW,
				batteryType: state.battery.batteryType,
				systemVoltage: state.battery.systemVoltage,
				inverterEfficiency: state.battery.runtimeInvEff,
			} );

			stage.innerHTML =
				'<h4 class="gwcr-section-title">Battery Bank Sizer</h4>' +
				'<div class="gwcr-form-grid">' +
					'<div class="gwcr-field"><label>Daily Energy Need (Wh)</label><input type="number" min="10" step="10" data-gwcr-bind="battery.dailyWh" value="' + escapeHtml( state.battery.dailyWh ) + '"></div>' +
					'<div class="gwcr-field"><label>Days of Autonomy</label><input type="number" min="0.5" max="14" step="0.5" data-gwcr-bind="battery.autonomyDays" value="' + escapeHtml( state.battery.autonomyDays ) + '"></div>' +
					'<div class="gwcr-field"><label>Battery Chemistry</label><select data-gwcr-bind="battery.batteryType">' +
						'<option value="lifepo4"' + ( state.battery.batteryType === 'lifepo4' ? ' selected' : '' ) + '>LiFePO4 (12.8V / 80% DoD)</option>' +
						'<option value="agm"' + ( state.battery.batteryType === 'agm' ? ' selected' : '' ) + '>AGM (12.0V / 50% DoD)</option>' +
						'<option value="lead_acid"' + ( state.battery.batteryType === 'lead_acid' ? ' selected' : '' ) + '>Lead Acid (12.0V / 50% DoD)</option>' +
					'</select></div>' +
					'<div class="gwcr-field"><label>System Voltage</label><select data-gwcr-bind="battery.systemVoltage">' +
						'<option value="12"' + ( state.battery.systemVoltage === 12 ? ' selected' : '' ) + '>12V</option>' +
						'<option value="24"' + ( state.battery.systemVoltage === 24 ? ' selected' : '' ) + '>24V</option>' +
						'<option value="48"' + ( state.battery.systemVoltage === 48 ? ' selected' : '' ) + '>48V</option>' +
					'</select></div>' +
					'<div class="gwcr-field"><label>Loads Run On</label><select data-gwcr-bind="battery.loadType">' +
						'<option value="ac"' + ( state.battery.loadType === 'ac' ? ' selected' : '' ) + '>AC via Inverter (90% eff)</option>' +
						'<option value="dc"' + ( state.battery.loadType === 'dc' ? ' selected' : '' ) + '>DC Direct (100%)</option>' +
					'</select></div>' +
					'<div class="gwcr-field"><label>Temp Derating Factor</label><input type="number" min="0.5" max="1.0" step="0.05" data-gwcr-bind="battery.tempDeratingFactor" value="' + escapeHtml( state.battery.tempDeratingFactor ) + '"></div>' +
				'</div>' +
				'<div class="gwcr-metrics">' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Minimum Capacity</span><strong class="gwcr-metric-value" data-gwcr-out="bat-min-ah">' + escapeHtml( String( bank.minAh ) ) + ' Ah</strong><span class="gwcr-metric-note">At ' + escapeHtml( formatNum( bank.nominalVoltage, 1 ) ) + 'V nominal</span></div>' +
					'<div class="gwcr-metric-card is-primary"><span class="gwcr-metric-label">Suggested Bank Size</span><strong class="gwcr-metric-value" data-gwcr-out="bat-suggested-ah">' + escapeHtml( String( bank.suggestedAh ) ) + ' Ah</strong><span class="gwcr-metric-note">Next common battery size</span></div>' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Total Storage</span><strong class="gwcr-metric-value" data-gwcr-out="bat-total-wh">' + escapeHtml( formatNum( bank.totalWh, 1 ) ) + ' Wh</strong><span class="gwcr-metric-note">' + escapeHtml( String( bank.suggestedAh ) ) + ' Ah × ' + escapeHtml( formatNum( bank.nominalVoltage, 1 ) ) + ' V</span></div>' +
					'<div class="gwcr-metric-card is-amber"><span class="gwcr-metric-label">Usable Storage</span><strong class="gwcr-metric-value" data-gwcr-out="bat-usable-wh">' + escapeHtml( formatNum( bank.usableWh, 1 ) ) + ' Wh</strong><span class="gwcr-metric-note">At ' + escapeHtml( String( Math.round( bank.dod * 100 ) ) ) + '% DoD</span></div>' +
				'</div>' +
				'<div class="gwcr-section-divider">' +
					'<h4 class="gwcr-section-title">Peukert Battery Runtime Estimator</h4>' +
					'<div class="gwcr-form-grid">' +
						'<div class="gwcr-field"><label>Battery Bank (Ah)</label><input type="number" min="1" step="5" data-gwcr-bind="battery.runtimeAh" value="' + escapeHtml( state.battery.runtimeAh ) + '"></div>' +
						'<div class="gwcr-field"><label>Continuous Load (W)</label><input type="number" min="1" step="5" data-gwcr-bind="battery.runtimeLoadW" value="' + escapeHtml( state.battery.runtimeLoadW ) + '"></div>' +
						'<div class="gwcr-field"><label>Inverter Efficiency</label><input type="number" min="0.7" max="1.0" step="0.01" data-gwcr-bind="battery.runtimeInvEff" value="' + escapeHtml( state.battery.runtimeInvEff ) + '"></div>' +
					'</div>' +
					'<div class="gwcr-metrics">' +
						'<div class="gwcr-metric-card is-primary"><span class="gwcr-metric-label">Estimated Runtime</span><strong class="gwcr-metric-value" data-gwcr-out="bat-runtime-h">' + escapeHtml( formatNum( rt.runtimeHours, 3 ) ) + ' h</strong><span class="gwcr-metric-note">Peukert k = ' + escapeHtml( formatNum( getPeukert( ref, state.battery.batteryType ), 2 ) ) + '</span></div>' +
						'<div class="gwcr-metric-card"><span class="gwcr-metric-label">DC Draw Current</span><strong class="gwcr-metric-value" data-gwcr-out="bat-runtime-a">' + escapeHtml( formatNum( rt.amps, 2 ) ) + ' A</strong><span class="gwcr-metric-note">At ' + escapeHtml( formatNum( rt.nominalVoltage, 1 ) ) + 'V nominal</span></div>' +
					'</div>' +
				'</div>';

			bindInputs( stage );
		}

		function renderInverter() {
			var res = calculateInverter( ref, state.inverter );
			stage.innerHTML =
				'<h4 class="gwcr-section-title">Inverter &amp; DC Input Fuse Sizer</h4>' +
				'<div class="gwcr-form-grid">' +
					'<div class="gwcr-field"><label>Continuous Running Load (W)</label><input type="number" min="10" step="10" data-gwcr-bind="inverter.runningW" value="' + escapeHtml( state.inverter.runningW ) + '"></div>' +
					'<div class="gwcr-field"><label>Start-Up Surge Factor (×)</label><input type="number" min="1.0" max="5.0" step="0.1" data-gwcr-bind="inverter.surgeFactor" value="' + escapeHtml( state.inverter.surgeFactor ) + '"></div>' +
					'<div class="gwcr-field"><label>Battery System Voltage</label><select data-gwcr-bind="inverter.voltage">' +
						'<option value="12"' + ( state.inverter.voltage === 12 ? ' selected' : '' ) + '>12V DC</option>' +
						'<option value="24"' + ( state.inverter.voltage === 24 ? ' selected' : '' ) + '>24V DC</option>' +
						'<option value="48"' + ( state.inverter.voltage === 48 ? ' selected' : '' ) + '>48V DC</option>' +
					'</select></div>' +
					'<div class="gwcr-field"><label>Inverter Waveform</label><select data-gwcr-bind="inverter.inverterType">' +
						'<option value="pure_sine"' + ( state.inverter.inverterType === 'pure_sine' ? ' selected' : '' ) + '>Pure Sine (90% eff)</option>' +
						'<option value="modified_sine"' + ( state.inverter.inverterType === 'modified_sine' ? ' selected' : '' ) + '>Modified Sine (85% eff)</option>' +
					'</select></div>' +
				'</div>' +
				'<div class="gwcr-metrics">' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Start-Up Peak</span><strong class="gwcr-metric-value" data-gwcr-out="inv-peak-w">' + escapeHtml( formatNum( res.peakW, 0 ) ) + ' W</strong><span class="gwcr-metric-note">Running × Surge Factor</span></div>' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Min Continuous Rating</span><strong class="gwcr-metric-value" data-gwcr-out="inv-min-w">' + escapeHtml( String( res.minContinuousW ) ) + ' W</strong><span class="gwcr-metric-note">80% headroom &amp; 2× surge</span></div>' +
					'<div class="gwcr-metric-card is-primary"><span class="gwcr-metric-label">Suggested Inverter</span><strong class="gwcr-metric-value" data-gwcr-out="inv-suggested-w">' + escapeHtml( String( res.suggestedW ) ) + ' W</strong><span class="gwcr-metric-note">Standard continuous size</span></div>' +
					'<div class="gwcr-metric-card is-amber"><span class="gwcr-metric-label">NEC 125% DC Fuse</span><strong class="gwcr-metric-value" data-gwcr-out="inv-fuse-a">' + escapeHtml( res.fuseA !== null ? res.fuseA + ' A' : '> 600 A' ) + '</strong><span class="gwcr-metric-note">Full load draw: ' + escapeHtml( formatNum( res.dcAmps, 1 ) ) + ' A</span></div>' +
				'</div>';

			bindInputs( stage );
		}

		function renderWire() {
			var wg = calculateWireGauge( ref, {
				watts: state.wire.watts,
				voltage: state.wire.voltage,
				oneWayLength: state.wire.oneWayLength,
				lengthUnit: state.wire.lengthUnit,
				maxDropFraction: state.wire.maxDropFraction,
				cableRun: state.wire.cableRun,
			} );

			var vd = calculateVoltageDrop( ref, {
				wireLength: state.wire.vdLength,
				lengthUnit: state.wire.vdLengthUnit,
				wireGauge: state.wire.vdGauge,
				current: state.wire.vdCurrent,
				voltage: state.wire.vdVoltage,
				wireMaterial: state.wire.vdMaterial,
				circuitType: state.wire.vdCircuit,
			} );

			var awgList = ( ref.wireConstants && ref.wireConstants.awgOrder ) || [ '18', '16', '14', '12', '10', '8', '6', '4', '3', '2', '1', '1/0', '2/0', '3/0', '4/0' ];
			var gaugeOptions = '';
			for ( var i = 0; i < awgList.length; i++ ) {
				var g = awgList[ i ];
				gaugeOptions += '<option value="' + escapeHtml( g ) + '"' + ( state.wire.vdGauge === g ? ' selected' : '' ) + '>' + escapeHtml( g ) + ' AWG</option>';
			}

			var wgMetrics = wg.exceeds40
				? '<p class="gwcr-callout is-danger">Current (' + escapeHtml( formatNum( wg.amps, 1 ) ) + ' A) and length exceed single 4/0 AWG copper capacity. Increase system voltage or use parallel conductors per NEC 310.10(G).</p>'
				: '<div class="gwcr-metrics">' +
					'<div class="gwcr-metric-card is-primary"><span class="gwcr-metric-label">Recommended Copper</span><strong class="gwcr-metric-value" data-gwcr-out="wire-gauge">' + escapeHtml( wg.gauge ) + ' AWG</strong><span class="gwcr-metric-note">Limited by ' + escapeHtml( wg.limitedBy ) + '</span></div>' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">IEC 60228 Metric</span><strong class="gwcr-metric-value" data-gwcr-out="wire-iec">' + escapeHtml( wg.iecMm2 !== null ? wg.iecMm2 + ' mm²' : '> 300 mm²' ) + '</strong><span class="gwcr-metric-note">AWG area: ' + escapeHtml( formatNum( wg.areaMm2, 1 ) ) + ' mm²</span></div>' +
					'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Voltage Drop</span><strong class="gwcr-metric-value" data-gwcr-out="wire-drop-v">' + escapeHtml( formatNum( wg.dropVolts, 3 ) ) + ' V</strong><span class="gwcr-metric-note">' + escapeHtml( formatNum( wg.dropPercent, 2 ) ) + '% at ' + escapeHtml( formatNum( wg.amps, 1 ) ) + ' A</span></div>' +
					'<div class="gwcr-metric-card is-amber"><span class="gwcr-metric-label">NEC 125% Fuse</span><strong class="gwcr-metric-value" data-gwcr-out="wire-fuse-a">' + escapeHtml( wg.fuseA !== null ? wg.fuseA + ' A' : '> 600 A' ) + '</strong><span class="gwcr-metric-note">75°C ampacity: ' + escapeHtml( String( wg.ampacity ) ) + ' A</span></div>' +
				'</div>';

			stage.innerHTML =
				'<h4 class="gwcr-section-title">DC Copper Wire Gauge &amp; NEC Fuse Sizer</h4>' +
				'<div class="gwcr-form-grid">' +
					'<div class="gwcr-field"><label>Load Power (W)</label><input type="number" min="1" step="10" data-gwcr-bind="wire.watts" value="' + escapeHtml( state.wire.watts ) + '"></div>' +
					'<div class="gwcr-field"><label>DC Voltage (V)</label><select data-gwcr-bind="wire.voltage">' +
						'<option value="12"' + ( state.wire.voltage === 12 ? ' selected' : '' ) + '>12V</option>' +
						'<option value="24"' + ( state.wire.voltage === 24 ? ' selected' : '' ) + '>24V</option>' +
						'<option value="48"' + ( state.wire.voltage === 48 ? ' selected' : '' ) + '>48V</option>' +
					'</select></div>' +
					'<div class="gwcr-field"><label>One-Way Length</label><input type="number" min="0.5" step="0.5" data-gwcr-bind="wire.oneWayLength" value="' + escapeHtml( state.wire.oneWayLength ) + '"></div>' +
					'<div class="gwcr-field"><label>Length Unit</label><select data-gwcr-bind="wire.lengthUnit">' +
						'<option value="feet"' + ( state.wire.lengthUnit === 'feet' ? ' selected' : '' ) + '>Feet (ft)</option>' +
						'<option value="metres"' + ( state.wire.lengthUnit === 'metres' ? ' selected' : '' ) + '>Meters (m)</option>' +
					'</select></div>' +
					'<div class="gwcr-field"><label>Max Voltage Drop</label><select data-gwcr-bind="wire.maxDropFraction">' +
						'<option value="0.02"' + ( state.wire.maxDropFraction === 0.02 ? ' selected' : '' ) + '>2% (Critical / Solar)</option>' +
						'<option value="0.03"' + ( state.wire.maxDropFraction === 0.03 ? ' selected' : '' ) + '>3% (ABYC / Branch)</option>' +
						'<option value="0.05"' + ( state.wire.maxDropFraction === 0.05 ? ' selected' : '' ) + '>5% (Max Feeder+Branch)</option>' +
						'<option value="0.1"' + ( state.wire.maxDropFraction === 0.1 ? ' selected' : '' ) + '>10% (Non-critical DC)</option>' +
					'</select></div>' +
					'<div class="gwcr-field"><label>Cable Installation</label><select data-gwcr-bind="wire.cableRun">' +
						'<option value="bundled"' + ( state.wire.cableRun === 'bundled' ? ' selected' : '' ) + '>Bundled / Conduit (NEC 310.16)</option>' +
						'<option value="open_air"' + ( state.wire.cableRun === 'open_air' ? ' selected' : '' ) + '>Free Air (NEC 310.17 / ABYC)</option>' +
					'</select></div>' +
				'</div>' +
				wgMetrics +
				'<div class="gwcr-section-divider">' +
					'<h4 class="gwcr-section-title">DC / AC Voltage Drop Checker</h4>' +
					'<div class="gwcr-form-grid">' +
						'<div class="gwcr-field"><label>One-Way Length</label><input type="number" min="0.5" step="1" data-gwcr-bind="wire.vdLength" value="' + escapeHtml( state.wire.vdLength ) + '"></div>' +
						'<div class="gwcr-field"><label>Unit</label><select data-gwcr-bind="wire.vdLengthUnit">' +
							'<option value="feet"' + ( state.wire.vdLengthUnit === 'feet' ? ' selected' : '' ) + '>Feet (ft)</option>' +
							'<option value="metres"' + ( state.wire.vdLengthUnit === 'metres' ? ' selected' : '' ) + '>Meters (m)</option>' +
						'</select></div>' +
						'<div class="gwcr-field"><label>Wire Gauge (AWG)</label><select data-gwcr-bind="wire.vdGauge">' + gaugeOptions + '</select></div>' +
						'<div class="gwcr-field"><label>Current (A)</label><input type="number" min="0.1" step="1" data-gwcr-bind="wire.vdCurrent" value="' + escapeHtml( state.wire.vdCurrent ) + '"></div>' +
						'<div class="gwcr-field"><label>Source Voltage (V)</label><input type="number" min="1" step="1" data-gwcr-bind="wire.vdVoltage" value="' + escapeHtml( state.wire.vdVoltage ) + '"></div>' +
						'<div class="gwcr-field"><label>Conductor</label><select data-gwcr-bind="wire.vdMaterial">' +
							'<option value="copper"' + ( state.wire.vdMaterial === 'copper' ? ' selected' : '' ) + '>Copper (75°C)</option>' +
							'<option value="aluminum"' + ( state.wire.vdMaterial === 'aluminum' ? ' selected' : '' ) + '>Aluminum (75°C)</option>' +
						'</select></div>' +
						'<div class="gwcr-field"><label>Circuit Type</label><select data-gwcr-bind="wire.vdCircuit">' +
							'<option value="dc"' + ( state.wire.vdCircuit === 'dc' ? ' selected' : '' ) + '>DC (2-wire)</option>' +
							'<option value="ac_single"' + ( state.wire.vdCircuit === 'ac_single' ? ' selected' : '' ) + '>AC Single-Phase</option>' +
							'<option value="ac_three"' + ( state.wire.vdCircuit === 'ac_three' ? ' selected' : '' ) + '>AC Three-Phase</option>' +
						'</select></div>' +
					'</div>' +
					'<div class="gwcr-metrics">' +
						'<div class="gwcr-metric-card is-primary"><span class="gwcr-metric-label">Voltage Drop</span><strong class="gwcr-metric-value" data-gwcr-out="vd-volts">' + escapeHtml( formatNum( vd.voltageDrop, 3 ) ) + ' V</strong><span class="gwcr-metric-note">NEC Ch. 9 Table 8 (75°C)</span></div>' +
						'<div class="gwcr-metric-card is-amber"><span class="gwcr-metric-label">Drop Percentage</span><strong class="gwcr-metric-value" data-gwcr-out="vd-pct">' + escapeHtml( formatNum( vd.voltageDropPercent, 2 ) ) + '%</strong><span class="gwcr-metric-note">Target ≤ 3% branch</span></div>' +
						'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Voltage at Load</span><strong class="gwcr-metric-value" data-gwcr-out="vd-load-v">' + escapeHtml( formatNum( vd.voltageAtLoad, 3 ) ) + ' V</strong><span class="gwcr-metric-note">Delivered terminal voltage</span></div>' +
						'<div class="gwcr-metric-card"><span class="gwcr-metric-label">Wire Power Loss</span><strong class="gwcr-metric-value" data-gwcr-out="vd-loss-w">' + escapeHtml( formatNum( vd.powerLoss, 2 ) ) + ' W</strong><span class="gwcr-metric-note">Heat dissipated in cable</span></div>' +
					'</div>' +
				'</div>';

			bindInputs( stage );
		}

		function bindInputs( container ) {
			var inputs = container.querySelectorAll( '[data-gwcr-bind]' );
			for ( var i = 0; i < inputs.length; i++ ) {
				var el = inputs[ i ];
				var evName = el.tagName === 'SELECT' ? 'change' : 'input';
				el.addEventListener( evName, function ( event ) {
					var target = event.currentTarget;
					var key = target.getAttribute( 'data-gwcr-bind' );
					if ( ! key ) {
						return;
					}
					var parts = key.split( '.' );
					var section = parts[ 0 ];
					var prop = parts[ 1 ];
					var val = target.value;

					if ( target.type === 'number' ) {
						if ( prop === 'minTempC' || prop === 'vocTempCoeffPctPerC' ) {
							state[ section ][ prop ] = parseNumber( val, state[ section ][ prop ] );
						} else {
							state[ section ][ prop ] = parsePositive( val, state[ section ][ prop ] );
						}
					} else if ( prop === 'systemVoltage' || prop === 'voltage' ) {
						state[ section ][ prop ] = parseInt( val, 10 ) || 12;
					} else if ( prop === 'maxDropFraction' ) {
						state[ section ][ prop ] = parseFloat( val ) || 0.03;
					} else {
						state[ section ][ prop ] = val;
					}

					if ( section !== 'newLoad' ) {
						var activeBind = key;
						var selStart = target.selectionStart;
						renderStage();
						var restored = stage.querySelector( '[data-gwcr-bind="' + activeBind + '"]' );
						if ( restored ) {
							restored.focus();
							if ( typeof selStart === 'number' && restored.setSelectionRange && restored.type === 'text' ) {
								restored.setSelectionRange( selStart, selStart );
							}
						}
					}
				} );
			}
		}

		function renderStage() {
			if ( state.tab === 'loads' ) {
				renderLoads();
			} else if ( state.tab === 'solar' ) {
				renderSolar();
			} else if ( state.tab === 'inverter' ) {
				renderInverter();
			} else if ( state.tab === 'wire' ) {
				renderWire();
			} else {
				renderBattery();
			}
		}

		updateTabs();
		renderStage();
	}

	function boot() {
		var nodes = document.querySelectorAll( '[data-gwcr-widget]' );
		for ( var i = 0; i < nodes.length; i++ ) {
			initWidget( nodes[ i ] );
		}
	}

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', boot );
	} else {
		boot();
	}
} )();
