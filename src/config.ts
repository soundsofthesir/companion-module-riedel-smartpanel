import { Regex, type SomeCompanionConfigField } from '@companion-module/base'
import { PANEL_CHOICES } from './panels.js'
import { DEFAULT_SCHEME, POSITION_CHOICES } from './racecontrol.js'

export interface DeviceConfig {
	bonjourHost?: string
	host?: string
	port?: number
	enableKeyEvents?: boolean
	enableMuteState?: boolean
	rrcsHost?: string
	rrcsPort?: number
	artistNode?: number
	artistPort?: number
	enableRotaryGang?: boolean
	gangSourcePanel?: number
	gangSourceKey?: number
	gangTargetPanel?: number
	gangTargetKeys?: string
	enableRaceControl?: boolean
	raceControlSubnet?: string
	raceControlBase?: number
	raceControlStride?: number
	raceControlProbeMs?: number
	raceControlCacheMs?: number
	followRaceControlPosition?: boolean
	raceControlPosition?: number
}

/**
 * Default value for every config field that declares one, keyed by field id.
 *
 * Derived from getConfigFields() rather than written out again, so it cannot
 * drift from the fields themselves. Used by the upgrade script to backfill
 * connections created before a field existed - see upgrades.ts.
 */
export function getConfigDefaults(): Record<string, unknown> {
	const defaults: Record<string, unknown> = {}
	for (const field of getConfigFields()) {
		const candidate = field as { id?: string; default?: unknown }
		if (candidate.id && candidate.default !== undefined) {
			defaults[candidate.id] = candidate.default
		}
	}
	return defaults
}

export function getConfigFields(): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			width: 12,
			label: 'Information',
			value: 'This module controls Riedel Smart Panels via WebSocket.',
		},
		{
			type: 'bonjour-device',
			id: 'bonjourHost',
			label: 'Device',
			width: 8,
			isVisible: (options) => options['followRaceControlPosition'] !== true,
		},
		{
			type: 'static-text',
			id: 'bonjourHost-filler',
			width: 8,
			label: '',
			value: '',
			isVisible: (options) => !!options['bonjourHost'],
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Panel IP Address',
			width: 8,
			default: '',
			regex: Regex.IP,
			isVisible: (options) => !options['bonjourHost'] && options['followRaceControlPosition'] !== true,
		},
		{
			type: 'number',
			id: 'port',
			label: 'WebSocket Port',
			width: 4,
			default: 80,
			min: 1,
			max: 65535,
			isVisible: (options) => !options['bonjourHost'],
		},
		// Both monitoring features are opt-in: they open a second connection to the
		// panel and (for mute state) decode display images, so they stay off unless
		// asked for. This also means upgrading an existing connection changes nothing.
		{
			type: 'checkbox',
			id: 'enableKeyEvents',
			label: 'Monitor key presses (opens a second /live-view connection)',
			width: 12,
			default: false,
		},
		{
			type: 'checkbox',
			id: 'enableMuteState',
			label: 'Monitor mute state and volume (decodes the key displays; needed for Set Key Mute)',
			width: 12,
			default: false,
			isVisible: (options) => options['enableKeyEvents'] === true,
		},
		// --- Artist / RRCS (optional) ---
		// The panel's own API can only reach keys on the page it is currently showing.
		// RRCS addresses keys by page, so it can mute a key on a page nobody is looking
		// at. Leave the host blank and none of it is used.
		{
			type: 'static-text',
			id: 'rrcs-info',
			width: 12,
			label: 'Artist / RRCS (optional)',
			value:
				'Fill this in only if you need to mute keys on a shift page the panel is not displaying. Set the host and leave Node/Port at 0: the module looks this panel up in Artist by name on first connect and fills them in. The "Discover Artist Address" action re-runs that if the panel is renamed.',
		},
		{
			type: 'textinput',
			id: 'rrcsHost',
			label: 'RRCS Host (Artist gateway) - leave blank to disable',
			width: 8,
			default: '',
		},
		{
			type: 'number',
			id: 'rrcsPort',
			label: 'RRCS Port',
			width: 4,
			default: 8193,
			// 0 means unset, matching artistNode/artistPort. With min:1 any
			// connection saved without an explicit port rendered as an invalid 0
			// and could not be saved at all.
			min: 0,
			max: 65535,
		},
		{
			type: 'number',
			id: 'artistNode',
			label: "This panel's Artist Node address (0 = discover automatically)",
			width: 6,
			default: 0,
			min: 0,
			max: 999,
			isVisible: (options) => !!options['rrcsHost'],
		},
		{
			type: 'number',
			id: 'artistPort',
			label: "This panel's Artist Port address (0 = discover automatically)",
			width: 6,
			default: 0,
			min: 0,
			max: 9999,
			isVisible: (options) => !!options['rrcsHost'],
		},
		// Ganged volume trim. Also opt-in: with it off the module never sends a rotary
		// step of its own, so an upgraded connection behaves exactly as before.
		{
			type: 'checkbox',
			id: 'enableRotaryGang',
			label: 'Gang one rotary to several keys (turning the source key trims them all together)',
			width: 12,
			default: false,
			isVisible: (options) => options['enableKeyEvents'] === true,
		},
		{
			type: 'dropdown',
			id: 'gangSourcePanel',
			label: 'Gang: source panel',
			width: 6,
			default: 0,
			choices: PANEL_CHOICES,
			isVisible: (options) => options['enableKeyEvents'] === true && options['enableRotaryGang'] === true,
		},
		{
			type: 'number',
			id: 'gangSourceKey',
			label: 'Gang: source key (its encoder drives the group)',
			width: 6,
			default: 1,
			min: 1,
			max: 32,
			isVisible: (options) => options['enableKeyEvents'] === true && options['enableRotaryGang'] === true,
		},
		{
			type: 'dropdown',
			id: 'gangTargetPanel',
			label: 'Gang: target panel',
			width: 6,
			default: 0,
			choices: PANEL_CHOICES,
			isVisible: (options) => options['enableKeyEvents'] === true && options['enableRotaryGang'] === true,
		},
		{
			type: 'textinput',
			id: 'gangTargetKeys',
			label: 'Gang: target keys (e.g. 1-8 or 1,3,5-7)',
			width: 6,
			default: '1-8',
			isVisible: (options) => options['enableKeyEvents'] === true && options['enableRotaryGang'] === true,
		},
		// --- Race control session addressing (optional) ---
		// A race control seat keeps its position across championships but each
		// championship has its own address. With this on, a button targets the seat
		// and the module finds the session that is actually online.
		{
			type: 'static-text',
			id: 'racecontrol-info',
			width: 12,
			label: 'Race Control Sessions (optional)',
			value:
				'For installations where one seat has a different IP per championship, addressed as ' +
				'&lt;subnet&gt;.(base + (position-1) x stride + session). Session numbers are 1-5 in the order ' +
				'listed in the Session dropdown. Leave off unless your site is addressed this way.',
		},
		{
			type: 'checkbox',
			id: 'enableRaceControl',
			label: 'Enable race control session addressing',
			width: 12,
			default: false,
		},
		// One connection that follows a seat, instead of one per seat x session.
		// The address is resolved at connect time and again before every reconnect,
		// so a session change is picked up by the normal reconnect path.
		{
			type: 'checkbox',
			id: 'followRaceControlPosition',
			label: 'This connection follows a race control position (resolves its own address)',
			width: 12,
			default: false,
			isVisible: (options) => options['enableRaceControl'] === true,
		},
		{
			type: 'dropdown',
			id: 'raceControlPosition',
			label: 'Position this connection follows',
			width: 12,
			default: 1,
			choices: POSITION_CHOICES,
			isVisible: (options) => options['enableRaceControl'] === true && options['followRaceControlPosition'] === true,
		},
		{
			type: 'static-text',
			id: 'followRaceControl-info',
			width: 12,
			label: '',
			value:
				'With this on, the Panel IP above is ignored - the module finds whichever session address is ' +
				'live for this position and connects there, re-resolving whenever the link drops. One ' +
				'connection per seat replaces one per seat and session.',
			isVisible: (options) => options['enableRaceControl'] === true && options['followRaceControlPosition'] === true,
		},
		{
			type: 'textinput',
			id: 'raceControlSubnet',
			label: `Subnet (first three octets, blank = ${DEFAULT_SCHEME.subnet})`,
			width: 6,
			default: DEFAULT_SCHEME.subnet,
			isVisible: (options) => options['enableRaceControl'] === true,
		},
		{
			type: 'number',
			id: 'raceControlBase',
			label: `Base octet (0 = default ${DEFAULT_SCHEME.base})`,
			width: 3,
			default: 200,
			min: 0,
			max: 255,
			isVisible: (options) => options['enableRaceControl'] === true,
		},
		{
			type: 'number',
			id: 'raceControlStride',
			label: `Octets per position (0 = default ${DEFAULT_SCHEME.stride})`,
			width: 3,
			default: 10,
			min: 0,
			max: 50,
			isVisible: (options) => options['enableRaceControl'] === true,
		},
		{
			type: 'number',
			id: 'raceControlProbeMs',
			label: 'Probe timeout (ms), 0 = default 1500 - a live panel answers in well under 500ms',
			width: 6,
			default: 1500,
			min: 0,
			max: 10000,
			isVisible: (options) => options['enableRaceControl'] === true,
		},
		{
			type: 'number',
			id: 'raceControlCacheMs',
			label: 'Re-use a resolved session for (ms)',
			width: 6,
			default: 20000,
			min: 0,
			max: 600000,
			isVisible: (options) => options['enableRaceControl'] === true,
		},
	]
}
