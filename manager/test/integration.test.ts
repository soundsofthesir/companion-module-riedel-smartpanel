import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import WebSocket from 'ws'
import { CompanionClient } from '../src/server/companion.js'
import { createHttpServer } from '../src/server/http.js'
import { Logger } from '../src/server/log.js'
import { PanelManager } from '../src/server/manager.js'
import { Store } from '../src/server/store.js'
import { VariableStore } from '../src/server/variables.js'
import type { LiveMessage, PanelConfig, Rule } from '../src/shared/types.js'
import { FakePanel, displayFrame, renderDisplay, waitFor } from './fake-panel.js'

let panel: FakePanel
let dir: string
let server: Server
let manager: PanelManager
let vars: VariableStore
let base: string

const api = async <T>(
	method: string,
	path: string,
	body?: unknown,
	cookie = '',
): Promise<{ status: number; data: T; cookie: string }> => {
	const res = await fetch(`${base}${path}`, {
		method,
		headers: { 'Content-Type': 'application/json', Cookie: cookie },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	return {
		status: res.status,
		data: (await res.json()) as T,
		cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '',
	}
}

const panelBody = (): Omit<PanelConfig, 'id'> => ({
	name: 'Desk 1',
	slug: 'desk1',
	target: { mode: 'ip', host: '127.0.0.1' },
	port: panel.port,
	enabled: true,
	monitorKeys: true,
	readDisplays: true,
	watchedKeys: { '0': '1-8', '1': '1-4' },
})

let log: Logger

beforeEach(async () => {
	panel = new FakePanel()
	dir = mkdtempSync(join(tmpdir(), 'pm-'))
	const store = new Store(join(dir, 'data.json'))
	log = new Logger()
	vars = new VariableStore(10)
	manager = new PanelManager(store, vars, log, new CompanionClient(() => 'http://127.0.0.1:1'))
	manager.start()
	server = createHttpServer({ store, manager, vars, log, webRoot: join(dir, 'web') })
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
	manager.stop()
	await new Promise((resolve) => server.close(resolve))
	await panel.close()
	rmSync(dir, { recursive: true, force: true })
})

describe('panel connection', () => {
	it('connects, publishes variables and finds attached panels', async () => {
		const { data } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await waitFor(() => vars.get('desk1', 'device_name') === 'Fake')
		await waitFor(() => manager.connection(data.id)?.status.subPanels.join(',') === '0,1')
		expect(vars.get('desk1', 'link')).toBe('connected')
		expect(manager.connection(data.id)?.status.keys).toBe('connected')
		expect(panel.commands('/LiveView/SubscribePanelEvents')).toHaveLength(1)
	})

	it('reads mute state from display frames, for watched keys only', async () => {
		await api('POST', '/api/panels', panelBody())
		await waitFor(() => panel.liveClients === 1)
		panel.pushBinary(displayFrame(0, 0, renderDisplay(2, [2, 12], { 2: 0.5 })))
		await waitFor(() => vars.get('desk1', 'key_3_muted') === 'true')
		expect(vars.get('desk1', 'key_1_muted')).toBe('false')
		expect(Number(vars.get('desk1', 'key_3_volume'))).toBeGreaterThanOrEqual(48)
		// Key 13 is muted on the panel but not watched.
		expect(vars.get('desk1', 'key_13_muted')).toBeUndefined()
		expect(vars.get('desk1', 'muted_keys')).toBe('3')
	})

	it('runs a rule when its key fires', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		const rule: Omit<Rule, 'id'> = {
			panelId: p.id,
			subPanel: 0,
			key: 5,
			trigger: 'press',
			enabled: true,
			name: 'Mute 6 and 7',
			condition: '$(event:key) == 5',
			steps: [
				[
					{ id: 'a', type: 'key_toggle_mute', options: { panel: 'self', subPanel: 0, keys: '6-7' } },
					{ id: 'b', type: 'set_variable', options: { name: 'last', value: 'pressed $(event:key)' } },
				],
			],
		}
		const created = await api<Rule>('POST', '/api/rules', rule)
		expect(created.status).toBe(200)
		await waitFor(() => panel.liveClients === 1)
		panel.pushLive('/LiveView/ButtonStateChanged', { panelId: 0, keyId: 4, buttonState: 'Pressed' })
		await waitFor(() => panel.commands('/LiveView/SimulateButton').length === 4)
		expect(panel.commands('/LiveView/SimulateButton').map((c) => [c.body.keyId, c.body.buttonState])).toEqual([
			[5, 'Pressed'],
			[6, 'Pressed'],
			[5, 'Released'],
			[6, 'Released'],
		])
		await waitFor(() => vars.get('custom', 'last') === 'pressed 5')
		expect(vars.get('desk1', 'key_5_button')).toBe('Pressed')
	})

	it('runs only while the lever in its condition is down, and watches that lever', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await api('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 2,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '$(desk1:p1_key_9_lever) == "Down"',
			steps: [[{ id: 'a', type: 'set_variable', options: { name: 'hit', value: '$(event:key)' } }]],
		})
		expect(manager.connection(p.id)?.isWatched(1, 9)).toBe(true)
		await waitFor(() => panel.liveClients === 1)
		panel.pushLive('/LiveView/ButtonStateChanged', { panelId: 0, keyId: 1, buttonState: 'Pressed' })
		await new Promise((r) => setTimeout(r, 200))
		expect(vars.get('custom', 'hit')).toBeUndefined()
		panel.pushLive('/LiveView/LeverStateChanged', { panelId: 1, keyId: 8, leverState: 'Down' })
		await waitFor(() => vars.get('desk1', 'p1_key_9_lever') === 'Down')
		panel.pushLive('/LiveView/ButtonStateChanged', { panelId: 0, keyId: 1, buttonState: 'Pressed' })
		await waitFor(() => vars.get('custom', 'hit') === '2')
	})

	it('sets mute state only on keys that need it', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await waitFor(() => panel.liveClients === 1)
		panel.pushBinary(displayFrame(0, 0, renderDisplay(2, [5], {})))
		await waitFor(() => vars.get('desk1', 'key_6_muted') === 'true')
		const { data: rule } = await api<Rule>('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 1,
			trigger: 'lever_up',
			enabled: true,
			name: '',
			condition: '',
			steps: [[{ id: 'a', type: 'key_mute', options: { keys: '6-7' } }]],
		})
		panel.pushLive('/LiveView/LeverStateChanged', { panelId: 0, keyId: 0, leverState: 'Up' })
		await waitFor(() => panel.commands('/LiveView/SimulateButton').length === 2)
		// Key 6 is already muted, so only key 7 (keyId 6) is pressed.
		expect(panel.commands('/LiveView/SimulateButton').map((c) => c.body.keyId)).toEqual([6, 6])
		expect(rule.trigger).toBe('lever_up')
	})

	it('unmutes only keys that are muted', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await waitFor(() => panel.liveClients === 1)
		panel.pushBinary(displayFrame(0, 0, renderDisplay(2, [5], {})))
		await waitFor(() => vars.get('desk1', 'key_6_muted') === 'true')
		await api('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 1,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '',
			steps: [[{ id: 'a', type: 'key_unmute', options: { keys: '6-7' } }]],
		})
		panel.pushLive('/LiveView/ButtonStateChanged', { panelId: 0, keyId: 0, buttonState: 'Pressed' })
		await waitFor(() => panel.commands('/LiveView/SimulateButton').length === 2)
		// Only key 6 (keyId 5) is muted, so only it is pressed.
		expect(panel.commands('/LiveView/SimulateButton').map((c) => c.body.keyId)).toEqual([5, 5])
	})

	it('still mutes the known keys when another key in the list cannot be read', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await waitFor(() => panel.liveClients === 1)
		// Only display 0 (keys 1-16) is drawn, so key 20's state is unknown.
		panel.pushBinary(displayFrame(0, 0, renderDisplay(2, [], {})))
		await waitFor(() => vars.get('desk1', 'key_6_muted') === 'false')
		await api('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 1,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '',
			steps: [[{ id: 'a', type: 'key_mute', options: { keys: '6,20' } }]],
		})
		panel.pushLive('/LiveView/ButtonStateChanged', { panelId: 0, keyId: 0, buttonState: 'Pressed' })
		await waitFor(() => panel.commands('/LiveView/SimulateButton').length === 2)
		expect(panel.commands('/LiveView/SimulateButton').map((c) => c.body.keyId)).toEqual([5, 5])
		expect(log.recent().some((e) => e.message.includes('key 20 is unknown; skipped'))).toBe(true)
	})

	it('runs the next step on each press and wraps after the last', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await waitFor(() => panel.liveClients === 1)
		const set = (value: string) => [{ id: value, type: 'set_variable', options: { name: 'pos', value } }]
		await api('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 2,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '',
			steps: [set('one'), set('two'), set('three')],
		})
		const seen: string[] = []
		for (let i = 0; i < 4; i++) {
			vars.set('custom', { pos: '' })
			panel.pushLive('/LiveView/ButtonStateChanged', { panelId: 0, keyId: 1, buttonState: 'Pressed' })
			await waitFor(() => (vars.get('custom', 'pos') ?? '') !== '')
			seen.push(vars.get('custom', 'pos')!)
		}
		expect(seen).toEqual(['one', 'two', 'three', 'one'])
		expect(vars.get('desk1', 'key_2_press_step')).toBe('2')
	})

	it('ignores events from keys that are not watched', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await api('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 20,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '',
			steps: [[{ id: 'a', type: 'set_variable', options: { name: 'hit', value: 'yes' } }]],
		})
		await waitFor(() => panel.liveClients === 1)
		panel.pushLive('/LiveView/ButtonStateChanged', { panelId: 0, keyId: 19, buttonState: 'Pressed' })
		await new Promise((r) => setTimeout(r, 200))
		expect(vars.get('custom', 'hit')).toBeUndefined()
	})
})

describe('reboot', () => {
	it('sends a reboot from the panel page and from a rule', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await waitFor(() => panel.liveClients === 1)
		expect((await api('POST', `/api/panels/${p.id}/reboot`)).status).toBe(200)
		const { data: rule } = await api<{ id: string }>('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 1,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '',
			steps: [[{ id: 'a', type: 'reboot', options: { panel: 'self' } }]],
		})
		await api('POST', `/api/rules/${rule.id}/run`)
		await waitFor(() => panel.commands('/Reboot/RebootDevice').length === 2)
	})

	it('refuses to reboot a panel that is not connected', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', { ...panelBody(), enabled: false })
		const res = await api<{ error: string }>('POST', `/api/panels/${p.id}/reboot`)
		expect(res.status).toBe(409)
		expect(res.data.error).toContain('not connected')
	})
})

describe('network actions', () => {
	const runRule = async (steps: Rule['steps']): Promise<void> => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await waitFor(() => vars.get('desk1', 'link') === 'connected')
		const { data: rule } = await api<{ id: string }>('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 1,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '',
			steps,
		})
		await api('POST', `/api/rules/${rule.id}/run`)
	}

	it('changes one interface address and keeps the rest of the settings', async () => {
		await runRule([
			[
				{
					id: 'a',
					type: 'network_address',
					options: {
						panel: 'self',
						interface: 'Media1',
						mode: 'static',
						ip: '10.0.0.9',
						mask: '255.255.0.0',
						gateway: '',
					},
				},
			],
		])
		await waitFor(() => panel.commands('/NetworkSettings/UpdateNetworkSettings').length === 1)
		const sent = panel.commands('/NetworkSettings/UpdateNetworkSettings')[0].body.networkSettings as {
			hostName: string
			networkInterfaceSettings: Array<{
				interfaceId: string
				dhcpActive: boolean
				ipv4Settings: Record<string, unknown>
			}>
		}
		expect(sent.hostName).toBe('fake')
		expect(sent.networkInterfaceSettings[0].dhcpActive).toBe(true)
		expect(sent.networkInterfaceSettings[1].ipv4Settings).toEqual({
			ipAddress: '10.0.0.9',
			prefixLength: 16,
			networkMaskConverted: '255.255.0.0',
			defaultGateway: '10.0.0.1',
		})
	})

	it('moves a media interface and sends every port back', async () => {
		await runRule([[{ id: 'a', type: 'network_port', options: { panel: 'self', interface: 'Media2', port: 'ETH4' } }]])
		await waitFor(() => panel.commands('/MediaPortAssignment/UpdateMediaPortAssignment').length === 1)
		expect(panel.commands('/MediaPortAssignment/UpdateMediaPortAssignment')[0].body.mediaPortAssignment).toEqual({
			media1ExternalPort: 'ETH1',
			media1Speed: 'Auto',
			media2ExternalPort: 'ETH4',
			media2Speed: 'Auto',
		})
	})

	it('logs an interface the panel does not have and sends nothing', async () => {
		await runRule([
			[{ id: 'a', type: 'network_address', options: { panel: 'self', interface: 'Media2', mode: 'dhcp' } }],
		])
		await waitFor(() => log.recent().some((e) => e.message.includes('panel has no Media2; it has Config1, Media1')))
		expect(panel.commands('/NetworkSettings/UpdateNetworkSettings')).toHaveLength(0)
	})
})

describe('web API', () => {
	it('rejects invalid input with a readable message', async () => {
		const res = await api<{ error: string }>('POST', '/api/panels', { ...panelBody(), slug: 'Has Spaces' })
		expect(res.status).toBe(400)
		expect(res.data.error).toContain('slug')
	})

	it('refuses a second panel with the same variable id', async () => {
		await api('POST', '/api/panels', panelBody())
		const res = await api<{ error: string }>('POST', '/api/panels', panelBody())
		expect(res.status).toBe(409)
	})

	it('requires login once a password is set', async () => {
		await api('PUT', '/api/settings/password', { password: 'secret' })
		expect((await api('POST', '/api/panels', panelBody())).status).toBe(401)
		expect((await api('POST', '/api/login', { password: 'wrong' })).status).toBe(401)
		const login = await api('POST', '/api/login', { password: 'secret' })
		expect(login.cookie).toMatch(/^pm_session=/)
		expect((await api('POST', '/api/panels', panelBody(), login.cookie)).status).toBe(200)
	})

	it('refuses writes from another site', async () => {
		const res = await fetch(`${base}/api/panels`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
			body: JSON.stringify(panelBody()),
		})
		expect(res.status).toBe(403)
	})

	it('sends a snapshot and then live variable changes on /live', async () => {
		const ws = new WebSocket(`${base.replace('http', 'ws')}/live`)
		const messages: LiveMessage[] = []
		ws.on('message', (d) => messages.push(JSON.parse(String(d)) as LiveMessage))
		await waitFor(() => messages.length > 0)
		expect(messages[0].type).toBe('snapshot')
		await api('PUT', '/api/custom/hello', { value: 'world' })
		await waitFor(() => messages.some((m) => m.type === 'variables' && m.changes['custom:hello'] === 'world'))
		ws.close()
	})

	it('deleting a panel removes its rules and variables', async () => {
		const { data: p } = await api<PanelConfig>('POST', '/api/panels', panelBody())
		await api('POST', '/api/rules', {
			panelId: p.id,
			subPanel: 0,
			key: 1,
			trigger: 'press',
			enabled: true,
			name: '',
			condition: '',
			steps: [[]],
		})
		await waitFor(() => vars.get('desk1', 'link') === 'connected')
		await api('DELETE', `/api/panels/${p.id}`)
		await waitFor(() => vars.get('desk1', 'link') === undefined)
		const ws = new WebSocket(`${base.replace('http', 'ws')}/live`)
		const snap = await new Promise<LiveMessage>((resolve) => ws.once('message', (d) => resolve(JSON.parse(String(d)))))
		ws.close()
		expect(snap.type === 'snapshot' && snap.rules).toEqual([])
	})
})

describe('seats', () => {
	const seatPanel = (seat: number): Omit<PanelConfig, 'id'> => ({
		...panelBody(),
		target: { mode: 'raceControl', seat },
	})
	const scheme = (ip: string) => ({
		sessions: [
			{ id: 1, label: 'F1' },
			{ id: 2, label: 'F2' },
		],
		seats: [{ id: 1, label: 'Race Director', ips: { '1': '127.0.0.9', '2': ip } }],
		pattern: { subnet: '127.0.0', base: 0, stride: 10 },
	})

	it('finds a seat panel at whichever address answers and reports the session', async () => {
		await api('PUT', '/api/seats', scheme('127.0.0.1'))
		await api('POST', '/api/panels', seatPanel(1))
		await waitFor(() => vars.get('desk1', 'link') === 'connected', 6000)
		expect(vars.get('desk1', 'host')).toBe('127.0.0.1')
		expect(vars.get('desk1', 'session')).toBe('F2')
		expect(vars.get('desk1', 'seat')).toBe('Race Director')
	})

	it('reconnects a seat panel when its addresses change', async () => {
		await api('PUT', '/api/seats', scheme('127.0.0.8'))
		await api('POST', '/api/panels', seatPanel(1))
		await waitFor(() => vars.get('desk1', 'link') === 'no_address', 6000)
		await api('PUT', '/api/seats', scheme('127.0.0.1'))
		await waitFor(() => vars.get('desk1', 'link') === 'connected', 6000)
	})

	it('refuses duplicate addresses, bad addresses and removing a seat in use', async () => {
		const dup = await api<{ error: string }>('PUT', '/api/seats', scheme('127.0.0.9'))
		expect(dup.status).toBe(400)
		expect(dup.data.error).toContain('Race Director / F1 and Race Director / F2')
		expect((await api('PUT', '/api/seats', scheme('10.0.0.300'))).status).toBe(400)
		await api('PUT', '/api/seats', scheme('127.0.0.1'))
		await api('POST', '/api/panels', seatPanel(1))
		const removed = await api<{ error: string }>('PUT', '/api/seats', { ...scheme('127.0.0.1'), seats: [] })
		expect(removed.status).toBe(409)
	})
})
