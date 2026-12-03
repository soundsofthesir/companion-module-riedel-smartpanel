import { describe, expect, it } from 'vitest'
import { formatKeySpec, parseKeySpec } from '../src/shared/keys.js'
import { parseStatusMessage } from '../src/server/panel/status.js'
import { decodeDisplayFrame } from '../src/server/panel/display.js'
import { duplicateIps, fillFromPattern, patternIp } from '../src/shared/seats.js'
import { migrate } from '../src/server/store.js'
import { DEFAULT_SETTINGS } from '../src/server/store.js'
import { displayFrame, renderDisplay } from './fake-panel.js'

describe('key specs', () => {
	it('parses ranges and drops keys a panel does not have', () => {
		expect(parseKeySpec('3, 1-2, 40, x, 5-5')).toEqual([1, 2, 3, 5])
	})

	it('formats keys back to the shortest spec', () => {
		expect(formatKeySpec([5, 1, 2, 3, 8, 9])).toBe('1-3,5,8-9')
		expect(formatKeySpec([])).toBe('')
	})
})

describe('status replies', () => {
	it('maps device info to variables', () => {
		const update = parseStatusMessage('/DeviceInfo/FetchDeviceInfoResponse', {
			deviceName: 'RC1',
			deviceInfo: { panelType: 'RSP-1232HL', serialNumber: '123' },
		})
		expect(update.variables).toEqual({ device_name: 'RC1', panel_type: 'RSP-1232HL', serial_number: '123' })
	})

	it('refetches when the panel only says something changed', () => {
		expect(parseStatusMessage('/StatusInfo/AlarmListChanged', {}).fetch).toEqual(['/StatusInfo/FetchAlarmList'])
	})
})

describe('seat table', () => {
	const pattern = { subnet: '10.1.2', base: 200, stride: 10 }

	it('fills each seat with its own block of addresses, in table order', () => {
		expect(patternIp(pattern, 0, 3)).toBe('10.1.2.203')
		expect(patternIp(pattern, 4, 1)).toBe('10.1.2.241')
		const seats = fillFromPattern({ ...DEFAULT_SETTINGS.raceControl, pattern })
		expect(seats[1].ips).toMatchObject({ '1': '10.1.2.211', '5': '10.1.2.215' })
	})

	it('finds an address used twice', () => {
		const scheme = {
			...DEFAULT_SETTINGS.raceControl,
			sessions: [{ id: 1, label: 'A' }],
			seats: [
				{ id: 1, label: 'Desk', ips: { '1': '10.0.0.5' } },
				{ id: 2, label: 'Window', ips: { '1': '10.0.0.5' } },
			],
		}
		expect(duplicateIps(scheme)).toEqual([{ ip: '10.0.0.5', where: ['Desk / A', 'Window / A'] }])
	})

	it('migrates computed seats and panel positions from the first version', () => {
		const old = {
			panels: [{ id: 'p', name: 'F1', target: { mode: 'raceControl', position: 2 } }],
			settings: {
				raceControl: {
					subnet: '10.46.70',
					base: 200,
					stride: 10,
					sessions: [{ id: 1, label: 'F1' }, { id: 3, label: 'F3' }],
					positions: [{ id: 1, label: 'RD' }, { id: 2, label: 'DRD' }],
				},
			},
		}
		const data = migrate(old as never)
		expect(data.panels[0].target).toEqual({ mode: 'raceControl', seat: 2 })
		expect(data.settings.raceControl.seats[1]).toEqual({ id: 2, label: 'DRD', ips: { '1': '10.46.70.211', '3': '10.46.70.213' } })
		expect(data.settings.raceControl.pattern).toEqual({ subnet: '10.46.70', base: 200, stride: 10 })
	})
})

describe('display decoding', () => {
	it('reads mute and volume per key on a master display', () => {
		const frame = decodeDisplayFrame(displayFrame(0, 1, renderDisplay(2, [0, 9], { 0: 0.5, 3: 0.9 })))
		expect(frame?.subPanel).toBe(0)
		const keys = frame!.keys
		expect(keys).toHaveLength(16)
		// Display 1 on a 2-row master starts at key id 16.
		expect(keys[0].keyId).toBe(16)
		expect(keys.filter((k) => k.muted).map((k) => k.keyId)).toEqual([16, 25])
		expect(keys[0].volume).toBeCloseTo(0.5, 1)
		expect(keys[3].volume).toBeCloseTo(0.9, 1)
		expect(keys[1].volume).toBeUndefined()
	})

	it('numbers expansion panel keys from a one-row display', () => {
		const frame = decodeDisplayFrame(displayFrame(2, 1, renderDisplay(1, [2], {})))
		expect(frame?.subPanel).toBe(2)
		expect(frame!.keys.map((k) => k.keyId)).toEqual([8, 9, 10, 11, 12, 13, 14, 15])
		expect(frame!.keys.find((k) => k.muted)?.keyId).toBe(10)
	})

	it('ignores the centre screen and broken frames', () => {
		expect(decodeDisplayFrame(displayFrame(0, 2, renderDisplay(1, [], {})))).toBeUndefined()
		expect(decodeDisplayFrame(Buffer.from([0, 0, 0]))).toBeUndefined()
	})
})

describe('key picker spec', async () => {
	const { parseSpec, buildSpec } = await import('../src/web/components/KeyPicker.js')

	it('splits the fired key, picked keys and other variables', () => {
		expect(parseSpec('$(event:key), 3-5, 1, $(custom:extra)')).toEqual({ fired: true, keys: [1, 3, 4, 5], extra: ['$(custom:extra)'] })
	})

	it('writes the shortest spec back', () => {
		expect(buildSpec({ fired: true, keys: [9, 10, 11, 16], extra: [] })).toBe('$(event:key),9-11,16')
		expect(buildSpec({ fired: false, keys: [], extra: [] })).toBe('')
	})
})

describe('mute action migration', () => {
	it('splits the old mute action by its mode', () => {
		const rule = (mode: string) => ({ id: 'r', panelId: 'p', subPanel: 0, key: 1, trigger: 'press', enabled: true, name: '', condition: '',
			actions: [{ id: 'a', type: 'key_mute', options: { keys: '1', mode } }] })
		const data = migrate({ rules: [rule('toggle'), rule('on'), rule('off')] } as never)
		expect(data.rules.map((r) => r.steps[0][0].type)).toEqual(['key_toggle_mute', 'key_mute', 'key_unmute'])
		expect(data.rules[0].steps[0][0].options).toEqual({ keys: '1' })
	})
})

describe('action clipboard', async () => {
	const { moveItem } = await import('../src/web/clipboard.js')

	it('moves an item to the given index', () => {
		expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
		expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
	})
})

describe('key paste', async () => {
	const { pasteKey } = await import('../src/server/key-paste.js')
	const panel = (id: string) => ({ id, name: id, slug: id, target: { mode: 'ip', host: 'h' }, port: 443, enabled: true,
		monitorKeys: true, readDisplays: true, watchedKeys: { '0': '1', '1': '' } })
	const rule = (key: number, subPanel = 0, trigger = 'press') => ({
		id: `r${subPanel}-${key}-${trigger}`, panelId: 'a', subPanel, key, trigger, enabled: true, name: '', condition: '',
		steps: [[{ id: 'x', type: 'key_toggle_mute', options: { panel: 'self', subPanel, keys: '$(event:key)' } }]],
	})
	const data = () => ({ version: 1, custom: {}, settings: {}, panels: [panel('a'), panel('b')], rules: [rule(1), rule(2, 0, 'turn')] }) as never
	const copied = (move: boolean, targets: Array<{ panelId: string; subPanel: number; key: number }>) => ({
		source: { panelId: 'a', subPanel: 0, key: 1 },
		rules: [{ trigger: 'press', enabled: true, name: 'n', condition: '', steps: rule(1).steps }],
		targets, move,
	}) as never

	it('copies rules onto other keys, replacing theirs, and watches them', () => {
		const out = pasteKey(data(), copied(false, [{ panelId: 'a', subPanel: 0, key: 2 }, { panelId: 'a', subPanel: 1, key: 3 }]))
		const on = (sp: number, k: number) => out.rules.filter((r) => r.subPanel === sp && r.key === k)
		expect(on(0, 1)).toHaveLength(1)
		expect(on(0, 2).map((r) => r.trigger)).toEqual(['press'])
		expect(on(1, 3)[0].steps[0][0].options.subPanel).toBe(1)
		expect(out.panels[0].watchedKeys).toEqual({ '0': '1-2', '1': '3' })
		expect(new Set(out.rules.map((r) => r.id)).size).toBe(out.rules.length)
	})

	it('moves a key to another panel and clears the source', () => {
		const out = pasteKey(data(), copied(true, [{ panelId: 'b', subPanel: 0, key: 5 }]))
		expect(out.rules.filter((r) => r.panelId === 'a' && r.key === 1)).toHaveLength(0)
		expect(out.rules.filter((r) => r.panelId === 'b' && r.key === 5)).toHaveLength(1)
		expect(out.panels[0].watchedKeys['0']).toBe('')
		expect(out.panels[1].watchedKeys['0']).toBe('1,5')
	})

	it('refuses an unknown panel', () => {
		expect(() => pasteKey(data(), copied(false, [{ panelId: 'z', subPanel: 0, key: 1 }]))).toThrow('No such panel')
	})
})

describe('action description', async () => {
	const { describeAction } = await import('../src/web/model.js')
	it('names the keys and other panels an action touches', () => {
		const panels = [{ id: 'p2', name: 'RC2' }] as never
		expect(describeAction({ id: 'a', type: 'volume_step', options: { panel: 'self', subPanel: 0, keys: '$(event:key),9-12', steps: '1' } }, panels))
			.toBe('Turn key volume: this key, 9-12')
		expect(describeAction({ id: 'a', type: 'key_mute', options: { panel: 'p2', subPanel: 0, keys: '4' } }, panels)).toBe('Mute keys: RC2 · 4')
		expect(describeAction({ id: 'a', type: 'delay', options: { ms: 500 } }, panels)).toBe('Wait: 500 ms')
	})
})

describe('clipboard expiry', async () => {
	const { expired, CLIPBOARD_TTL_MS } = await import('../src/web/clipboard.js')
	it('lets a copy be pasted until the window closes', () => {
		expect(expired(1000, 1000 + CLIPBOARD_TTL_MS - 1)).toBe(false)
		expect(expired(1000, 1000 + CLIPBOARD_TTL_MS)).toBe(true)
	})
})

describe('key grid layout', async () => {
	const { keyBanks } = await import('../src/web/pages/KeyGrid.js')
	const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
	it('lays the master out as two displays: 1-16 beside 17-32', () => {
		const [left, right] = keyBanks(range(32))
		expect(left).toEqual(range(16))
		expect(right).toEqual(range(16).map((k) => k + 16))
	})
	it('lays an expansion panel out as 1-8 beside 9-16', () => {
		expect(keyBanks(range(16))).toEqual([range(8), range(8).map((k) => k + 8)])
	})
})

describe('condition rows', async () => {
	const { readCondition, writeCondition } = await import('../src/shared/condition.js')

	it('round-trips simple expressions', () => {
		for (const text of [
			'$(rc1:session) == "Race"',
			'$(desk1:volume) > 10 && $(custom:armed)',
			'!$(custom:armed) || $(rc1:session) != $(custom:wanted)',
		])
			expect(writeCondition(readCondition(text)!)).toBe(text)
	})

	it('reads rows and quotes text values', () => {
		expect(readCondition("$(a:b) == 'x y'")).toEqual({ match: 'all', rows: [{ kind: 'variable', variable: 'a:b', op: 'eq', value: 'x y' }] })
		expect(writeCondition({ match: 'any', rows: [{ kind: 'variable', variable: 'a:b', op: 'ge', value: '3' }, { kind: 'variable', variable: 'c:d', op: 'eq', value: 'on air' }] })).toBe(
			'$(a:b) >= 3 || $(c:d) == "on air"',
		)
	})

	it('leaves rows without a variable out', () => {
		expect(writeCondition({ match: 'all', rows: [{ kind: 'variable', variable: '', op: 'eq', value: '1' }] })).toBe('')
	})

	it('reads and writes key and lever rows', () => {
		const text = '$(f1:p1_key_5_lever) == "Down" || $(f1:key_2_button) != "Pressed"'
		const model = readCondition(text)!
		expect(model.rows).toEqual([
			{ kind: 'key', panel: 'f1', subPanel: 1, key: 5, state: 'down' },
			{ kind: 'key', panel: 'f1', subPanel: 0, key: 2, state: 'not_held' },
		])
		expect(writeCondition(model)).toBe(text)
	})

	it('keeps brackets and mixed && and || as text', () => {
		expect(readCondition('($(a:b) == 1)')).toBeNull()
		expect(readCondition('$(a:b) && $(c:d) || $(e:f)')).toBeNull()
	})
})
