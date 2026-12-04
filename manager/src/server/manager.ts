import { EventEmitter } from 'node:events'
import type { ActionStep, PanelConfig, PanelStatus, Rule } from '../shared/types.js'
import { SELF_PANEL, defaultOptions } from '../shared/actions.js'
import { evaluateCondition, substitute, type Lookup } from './expressions.js'
import { keysOn, parseKeySpec, subPanelPrefix } from '../shared/keys.js'
import { PanelConnection, type KeyEvent } from './panel/connection.js'
import { pressKeyMomentary, TRIGGER_ENCODER_MUTE, describeErrorCode } from './rrcs.js'
import type { CompanionClient } from './companion.js'
import type { Logger } from './log.js'
import type { Store } from './store.js'
import type { VariableStore } from './variables.js'

/** Namespaces the manager owns. Any other namespace is read from Companion. */
const LOCAL_NAMESPACES = new Set(['internal', 'custom', 'event'])
const MAX_DELAY_MS = 60_000

interface RunContext {
	rule: Rule
	event: KeyEvent
	lookup: Lookup
	/** Log source, e.g. "F1-DRD key 17". */
	label: string
}

const PANEL_NAMES = ['Master', 'Expansion 1', 'Expansion 2', 'Expansion 3', 'Expansion 4']

/**
 * Owns every panel connection, routes key events to rules and runs their
 * actions. Emits `status` whenever a panel's connection state changes.
 */
export class PanelManager extends EventEmitter {
	private connections = new Map<string, PanelConnection>()
	private startedAt = Date.now()
	private clock: NodeJS.Timeout | null = null
	/** Index of the step each multi-step rule runs next. Starts at step 1 after a restart. */
	private positions = new Map<string, number>()

	constructor(
		private readonly store: Store,
		private readonly vars: VariableStore,
		private readonly log: Logger,
		private readonly companion: CompanionClient,
	) {
		super()
	}

	start(): void {
		const data = this.store.get()
		this.vars.set('custom', data.custom)
		for (const panel of data.panels) this.addConnection(panel)
		this.tick()
		this.clock = setInterval(() => this.tick(), 1000)
	}

	stop(): void {
		if (this.clock) clearInterval(this.clock)
		for (const c of this.connections.values()) c.stop()
		this.connections.clear()
	}

	statuses(): PanelStatus[] {
		return [...this.connections.values()].map((c) => c.status)
	}

	connection(panelId: string): PanelConnection | undefined {
		return this.connections.get(panelId)
	}

	/** Bring the running connections in line with the saved panel list. */
	syncPanels(): void {
		const panels = this.store.get().panels
		for (const [id, conn] of this.connections) {
			if (!panels.some((p) => p.id === id)) {
				conn.stop()
				this.connections.delete(id)
			}
		}
		for (const panel of panels) {
			const existing = this.connections.get(panel.id)
			if (existing) existing.update(panel)
			else this.addConnection(panel)
		}
	}

	/** Reconnect race control panels on these seats, so they find their panel at the new addresses. */
	restartSeats(seatIds: number[]): void {
		for (const panel of this.store.get().panels) {
			if (panel.target.mode === 'raceControl' && seatIds.includes(panel.target.seat)) {
				this.connections.get(panel.id)?.restart()
			}
		}
	}

	setCustom(name: string, value: string): void {
		this.store.update((d) => ({ ...d, custom: { ...d.custom, [name]: value } }))
		this.vars.set('custom', { [name]: value })
	}

	deleteCustom(name: string): void {
		this.store.update((d) => {
			const custom = { ...d.custom }
			delete custom[name]
			return { ...d, custom }
		})
		this.vars.clear('custom', (n) => n === name)
	}

	/** Run a rule's actions now, as if its key had fired. Used by the Test button. */
	async runRule(rule: Rule): Promise<void> {
		await this.execute(rule, {
			panelId: rule.panelId,
			subPanel: rule.subPanel,
			key: rule.key,
			trigger: rule.trigger,
			steps: 1,
		})
	}

	/** Look a variable up: manager values first, then Companion. */
	lookup: Lookup = async (namespace, name) => {
		const local = this.vars.get(namespace, name)
		if (local !== undefined) return local
		if (LOCAL_NAMESPACES.has(namespace) || this.store.get().panels.some((p) => p.slug === namespace)) return undefined
		return this.companion.getVariable(namespace, name)
	}

	private addConnection(panel: PanelConfig): void {
		const conn = new PanelConnection(panel, this.vars, this.log, () => this.store.get().settings.raceControl)
		conn.on('status', (status: PanelStatus) => this.emit('status', status))
		conn.on('key', (event: KeyEvent) => void this.onKey(event))
		this.connections.set(panel.id, conn)
		conn.start()
	}

	private tick(): void {
		const now = new Date()
		const statuses = this.statuses()
		this.vars.set('internal', {
			time_hms: now.toTimeString().slice(0, 8),
			date_iso: now.toISOString().slice(0, 10),
			uptime_s: String(Math.round((Date.now() - this.startedAt) / 1000)),
			panels_total: String(statuses.length),
			panels_connected: String(statuses.filter((s) => s.link === 'connected').length),
		})
	}

	private async onKey(event: KeyEvent): Promise<void> {
		const rules = this.store
			.get()
			.rules.filter(
				(r) =>
					r.enabled &&
					r.panelId === event.panelId &&
					r.subPanel === event.subPanel &&
					r.key === event.key &&
					r.trigger === event.trigger,
			)
		// Rules run side by side; a slow HTTP call in one never delays another.
		await Promise.all(rules.map((rule) => this.execute(rule, event)))
	}

	private async execute(rule: Rule, event: KeyEvent): Promise<void> {
		const panel = this.store.get().panels.find((p) => p.id === event.panelId)
		const eventVars: Record<string, string> = {
			panel: panel?.slug ?? '',
			key: String(event.key),
			sub_panel: String(event.subPanel),
			trigger: event.trigger,
			steps: String(event.steps),
		}
		const lookup: Lookup = async (ns, name) => (ns === 'event' ? eventVars[name] : this.lookup(ns, name))
		const label = `${panel?.name ?? '?'} key ${event.key}`
		try {
			if (!(await evaluateCondition(rule.condition, lookup))) return
		} catch (error) {
			this.log.error(label, `Condition "${rule.condition}" is invalid: ${errorText(error)}`)
			return
		}
		const ctx: RunContext = { rule, event, lookup, label }
		for (const step of this.takeStep(rule, panel?.slug)) {
			try {
				await this.runAction(step, ctx)
			} catch (error) {
				this.log.error(label, `${step.type} failed: ${errorText(error)}`)
				return
			}
		}
	}

	/** The actions for this fire, moving the rule on to its next step (wrapping after the last). */
	private takeStep(rule: Rule, slug: string | undefined): ActionStep[] {
		const count = rule.steps.length
		if (count <= 1) return rule.steps[0] ?? []
		const index = (this.positions.get(rule.id) ?? 0) % count
		const next = (index + 1) % count
		this.positions.set(rule.id, next)
		if (slug)
			this.vars.set(slug, {
				[`${subPanelPrefix(rule.subPanel)}key_${rule.key}_${rule.trigger}_step`]: String(next + 1),
			})
		return rule.steps[index]
	}

	private async runAction(step: ActionStep, ctx: RunContext): Promise<void> {
		const o = { ...defaultOptions(step.type), ...step.options }
		const text = (id: string): Promise<string> => substitute(String(o[id] ?? ''), ctx.lookup)
		const num = async (id: string): Promise<number> => {
			const n = Number(await text(id))
			if (Number.isNaN(n)) throw new Error(`${id} is not a number`)
			return n
		}
		const target = (): PanelConnection => this.targetPanel(String(o.panel), ctx.rule.panelId)
		const subPanel = Number(o.subPanel ?? 0)
		/** The keys the action names, less any its attached panel does not have. */
		const keys = async (): Promise<number[]> => {
			const all = parseKeySpec(await text('keys'))
			const missing = all.filter((k) => k > keysOn(subPanel))
			if (missing.length)
				this.log.warn(
					ctx.label,
					`${PANEL_NAMES[subPanel] ?? `Panel ${subPanel}`} has no key ${missing.join(', ')}; skipped`,
				)
			return all.filter((k) => k <= keysOn(subPanel))
		}

		switch (step.type) {
			case 'key_toggle_mute':
				await target().pressKeys(subPanel, await keys())
				return
			case 'key_mute':
			case 'key_unmute': {
				// A press toggles, so only press the keys not already in the wanted state.
				const conn = target()
				const wantMuted = step.type === 'key_mute'
				const wanted = await keys()
				const unknown = wanted.filter((k) => conn.keyState(subPanel, k).muted === undefined)
				if (unknown.length === wanted.length && wanted.length > 0)
					throw new Error(`mute state of key ${unknown.join(', ')} is unknown (watch it and read displays)`)
				if (unknown.length) this.log.warn(ctx.label, `Mute state of key ${unknown.join(', ')} is unknown; skipped`)
				await conn.pressKeys(
					subPanel,
					wanted.filter((k) => !unknown.includes(k) && conn.keyState(subPanel, k).muted !== wantMuted),
				)
				return
			}
			case 'key_press':
				await target().pressKeys(subPanel, await keys(), await num('holdMs'))
				return
			case 'volume_step':
				await target().turnKeys(subPanel, await keys(), Math.round(await num('steps')))
				return
			case 'artist_mute':
				await this.artistMute(String(o.panel), ctx.rule.panelId, subPanel, await num('page'), await num('key'))
				return
			case 'identify': {
				const conn = target()
				const mode = String(o.mode)
				if (mode !== 'flash') {
					conn.identify(mode === 'on')
					return
				}
				const ms = Math.min(Math.max(await num('seconds'), 0.5), 60) * 1000
				conn.identify(true)
				setTimeout(() => conn.identify(false), ms)
				return
			}
			case 'reboot': {
				this.log.warn(ctx.label, `Rebooting ${target().reboot()}`)
				return
			}
			case 'network_address': {
				const done = await target().setAddress({
					interfaceId: String(o.interface),
					dhcp: o.mode === 'dhcp',
					ip: (await text('ip')).trim(),
					mask: (await text('mask')).trim(),
					gateway: (await text('gateway')).trim(),
				})
				this.log.warn(ctx.label, done)
				return
			}
			case 'network_port':
				this.log.warn(ctx.label, await target().setMediaPort(String(o.interface), String(o.port)))
				return
			case 'set_variable': {
				const name = (await text('name')).trim()
				if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error(`"${name}" is not a valid variable name`)
				this.setCustom(name, await text('value'))
				return
			}
			case 'companion_press':
				await this.companion.press(await num('page'), await num('row'), await num('column'), String(o.mode) as 'press')
				return
			case 'companion_set_variable':
				await this.companion.setCustomVariable(await text('name'), await text('value'))
				return
			case 'http_request': {
				const method = String(o.method)
				const body = await text('body')
				const res = await fetch(await text('url'), {
					method,
					body: method === 'GET' || body === '' ? undefined : body,
					signal: AbortSignal.timeout(5000),
				})
				if (!res.ok) throw new Error(`HTTP ${res.status}`)
				return
			}
			case 'delay': {
				const ms = Math.min(Math.max(0, await num('ms')), MAX_DELAY_MS)
				await new Promise((resolve) => setTimeout(resolve, ms))
				return
			}
			case 'log':
				this.log.info(ctx.rule.name || 'Rule', await text('message'))
				return
		}
	}

	private targetPanel(option: string, rulePanelId: string): PanelConnection {
		const id = option === SELF_PANEL || option === '' ? rulePanelId : option
		const conn = this.connections.get(id)
		if (!conn) throw new Error('target panel no longer exists')
		return conn
	}

	private async artistMute(
		option: string,
		rulePanelId: string,
		subPanel: number,
		page: number,
		key: number,
	): Promise<void> {
		const id = option === SELF_PANEL || option === '' ? rulePanelId : option
		const panel = this.store.get().panels.find((p) => p.id === id)
		const { rrcs } = this.store.get().settings
		if (!rrcs.host) throw new Error('no Artist (RRCS) host in Settings')
		if (!panel?.artist?.node && !panel?.artist?.port)
			throw new Error(`${panel?.name ?? 'panel'} has no Artist node/port`)
		const code = await pressKeyMomentary(rrcs, {
			node: panel.artist.node,
			port: panel.artist.port,
			page,
			expansionPanel: subPanel,
			keyNumber: key,
			trigger: TRIGGER_ENCODER_MUTE,
		})
		if (code !== 0) throw new Error(`Artist replied ${describeErrorCode(code)}`)
	}
}

export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}
