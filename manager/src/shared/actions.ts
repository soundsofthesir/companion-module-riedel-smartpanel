import type { ActionType, OptionValue } from './types.js'

/**
 * What each action asks for. The browser renders its forms from this list and
 * the server fills in defaults from it, so the two never drift apart.
 *
 * Text options accept variables, e.g. `$(event:key)` or `$(rc1:session)`.
 */

export type OptionKind = 'text' | 'number' | 'select' | 'panel' | 'subpanel' | 'keys'

export interface OptionDef {
	id: string
	label: string
	kind: OptionKind
	default: OptionValue
	choices?: Array<{ id: string; label: string }>
	/** Show the field only while another option has this value. */
	visibleWhen?: { id: string; is: OptionValue }
}

/** Headings for the action picker, in the order it shows them. */
export const ACTION_GROUPS = ['Keys', 'Panel', 'Network', 'Variables', 'Companion', 'Other'] as const
export type ActionGroup = (typeof ACTION_GROUPS)[number]

export interface ActionDef {
	type: ActionType
	label: string
	group: ActionGroup
	options: OptionDef[]
}

/** `self` means the panel the rule belongs to. */
export const SELF_PANEL = 'self'

const panel: OptionDef = { id: 'panel', label: 'Panel', kind: 'panel', default: SELF_PANEL }
const subPanel: OptionDef = { id: 'subPanel', label: 'Attached panel', kind: 'subpanel', default: 0 }
const keys: OptionDef = { id: 'keys', label: 'Keys', kind: 'keys', default: '$(event:key)' }
const choices = (ids: string[]): Array<{ id: string; label: string }> => ids.map((id) => ({ id, label: id }))
const isStatic = { id: 'mode', is: 'static' }

export const ACTIONS: ActionDef[] = [
	{ type: 'key_toggle_mute', label: 'Toggle mute', group: 'Keys', options: [panel, subPanel, keys] },
	{ type: 'key_mute', label: 'Mute keys', group: 'Keys', options: [panel, subPanel, keys] },
	{ type: 'key_unmute', label: 'Unmute keys', group: 'Keys', options: [panel, subPanel, keys] },
	{
		type: 'key_press',
		label: 'Press keys',
		group: 'Keys',
		options: [panel, subPanel, keys, { id: 'holdMs', label: 'Hold (ms)', kind: 'number', default: 250 }],
	},
	{
		type: 'volume_step',
		label: 'Turn key volume',
		group: 'Keys',
		options: [panel, subPanel, keys, { id: 'steps', label: 'Steps', kind: 'text', default: '$(event:steps)' }],
	},
	{
		type: 'artist_mute',
		label: 'Toggle mute on any page (Artist)',
		group: 'Keys',
		options: [
			panel,
			subPanel,
			{ id: 'page', label: 'Page', kind: 'number', default: 1 },
			{ id: 'key', label: 'Key', kind: 'text', default: '$(event:key)' },
		],
	},
	{
		type: 'identify',
		label: 'Identify',
		group: 'Panel',
		options: [
			panel,
			{
				id: 'mode',
				label: 'Set to',
				kind: 'select',
				default: 'flash',
				choices: [
					{ id: 'flash', label: 'Flash' },
					{ id: 'on', label: 'On' },
					{ id: 'off', label: 'Off' },
				],
			},
			{ id: 'seconds', label: 'Flash for (s)', kind: 'number', default: 3 },
		],
	},
	{ type: 'reboot', label: 'Reboot panel', group: 'Panel', options: [panel] },
	{
		type: 'network_address',
		label: 'Set IP address',
		group: 'Network',
		options: [
			panel,
			{
				id: 'interface',
				label: 'Interface',
				kind: 'select',
				default: 'Media1',
				choices: choices(['Config1', 'Media1', 'Media2']),
			},
			{
				id: 'mode',
				label: 'Address',
				kind: 'select',
				default: 'static',
				choices: [
					{ id: 'static', label: 'Static' },
					{ id: 'dhcp', label: 'DHCP' },
				],
			},
			{ id: 'ip', label: 'IP address', kind: 'text', default: '', visibleWhen: isStatic },
			{ id: 'mask', label: 'Subnet mask', kind: 'text', default: '', visibleWhen: isStatic },
			{ id: 'gateway', label: 'Gateway', kind: 'text', default: '', visibleWhen: isStatic },
		],
	},
	{
		type: 'network_port',
		label: 'Assign media port',
		group: 'Network',
		options: [
			panel,
			{
				id: 'interface',
				label: 'Interface',
				kind: 'select',
				default: 'Media1',
				choices: choices(['Media1', 'Media2']),
			},
			{
				id: 'port',
				label: 'Port',
				kind: 'select',
				default: 'ETH1',
				choices: choices(['ETH1', 'ETH2', 'ETH3', 'ETH4']),
			},
		],
	},
	{
		type: 'set_variable',
		label: 'Set variable',
		group: 'Variables',
		options: [
			{ id: 'name', label: 'Name', kind: 'text', default: '' },
			{ id: 'value', label: 'Value', kind: 'text', default: '' },
		],
	},
	{
		type: 'companion_press',
		label: 'Press Companion button',
		group: 'Companion',
		options: [
			{ id: 'page', label: 'Page', kind: 'number', default: 1 },
			{ id: 'row', label: 'Row', kind: 'number', default: 0 },
			{ id: 'column', label: 'Column', kind: 'number', default: 0 },
			{
				id: 'mode',
				label: 'Action',
				kind: 'select',
				default: 'press',
				choices: [
					{ id: 'press', label: 'Press and release' },
					{ id: 'down', label: 'Down' },
					{ id: 'up', label: 'Up' },
				],
			},
		],
	},
	{
		type: 'companion_set_variable',
		label: 'Set Companion custom variable',
		group: 'Companion',
		options: [
			{ id: 'name', label: 'Name', kind: 'text', default: '' },
			{ id: 'value', label: 'Value', kind: 'text', default: '' },
		],
	},
	{
		type: 'http_request',
		label: 'HTTP request',
		group: 'Other',
		options: [
			{
				id: 'method',
				label: 'Method',
				kind: 'select',
				default: 'POST',
				choices: ['GET', 'POST', 'PUT'].map((m) => ({ id: m, label: m })),
			},
			{ id: 'url', label: 'URL', kind: 'text', default: '' },
			{ id: 'body', label: 'Body', kind: 'text', default: '' },
		],
	},
	{
		type: 'delay',
		label: 'Wait',
		group: 'Other',
		options: [{ id: 'ms', label: 'Milliseconds', kind: 'number', default: 500 }],
	},
	{
		type: 'log',
		label: 'Write to log',
		group: 'Other',
		options: [{ id: 'message', label: 'Message', kind: 'text', default: '' }],
	},
]

export function actionDef(type: ActionType): ActionDef {
	const def = ACTIONS.find((a) => a.type === type)
	if (!def) throw new Error(`Unknown action ${type}`)
	return def
}

export function defaultOptions(type: ActionType): Record<string, OptionValue> {
	return Object.fromEntries(actionDef(type).options.map((o) => [o.id, o.default]))
}
