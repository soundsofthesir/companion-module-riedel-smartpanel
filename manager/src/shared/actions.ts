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
}

export interface ActionDef {
	type: ActionType
	label: string
	options: OptionDef[]
}

/** `self` means the panel the rule belongs to. */
export const SELF_PANEL = 'self'

const panel: OptionDef = { id: 'panel', label: 'Panel', kind: 'panel', default: SELF_PANEL }
const subPanel: OptionDef = { id: 'subPanel', label: 'Attached panel', kind: 'subpanel', default: 0 }
const keys: OptionDef = { id: 'keys', label: 'Keys', kind: 'keys', default: '$(event:key)' }

export const ACTIONS: ActionDef[] = [
	{
		type: 'key_mute',
		label: 'Mute keys',
		options: [
			panel,
			subPanel,
			keys,
			{
				id: 'mode',
				label: 'Set to',
				kind: 'select',
				default: 'toggle',
				choices: [
					{ id: 'toggle', label: 'Toggle' },
					{ id: 'on', label: 'Muted' },
					{ id: 'off', label: 'Unmuted' },
				],
			},
		],
	},
	{
		type: 'key_press',
		label: 'Press keys',
		options: [panel, subPanel, keys, { id: 'holdMs', label: 'Hold (ms)', kind: 'number', default: 250 }],
	},
	{
		type: 'volume_step',
		label: 'Turn key volume',
		options: [panel, subPanel, keys, { id: 'steps', label: 'Steps', kind: 'text', default: '$(event:steps)' }],
	},
	{
		type: 'artist_mute',
		label: 'Toggle mute on any page (Artist)',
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
	{
		type: 'set_variable',
		label: 'Set variable',
		options: [
			{ id: 'name', label: 'Name', kind: 'text', default: '' },
			{ id: 'value', label: 'Value', kind: 'text', default: '' },
		],
	},
	{
		type: 'companion_press',
		label: 'Press Companion button',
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
		options: [
			{ id: 'name', label: 'Name', kind: 'text', default: '' },
			{ id: 'value', label: 'Value', kind: 'text', default: '' },
		],
	},
	{
		type: 'http_request',
		label: 'HTTP request',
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
	{ type: 'delay', label: 'Wait', options: [{ id: 'ms', label: 'Milliseconds', kind: 'number', default: 500 }] },
	{ type: 'log', label: 'Write to log', options: [{ id: 'message', label: 'Message', kind: 'text', default: '' }] },
]

export function actionDef(type: ActionType): ActionDef {
	const def = ACTIONS.find((a) => a.type === type)
	if (!def) throw new Error(`Unknown action ${type}`)
	return def
}

export function defaultOptions(type: ActionType): Record<string, OptionValue> {
	return Object.fromEntries(actionDef(type).options.map((o) => [o.id, o.default]))
}
