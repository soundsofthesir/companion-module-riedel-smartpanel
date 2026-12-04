import { EventEmitter } from 'node:events'
import WebSocket from 'ws'
import type { KeyState, PanelConfig, PanelStatus, RaceControlScheme, Trigger } from '../../shared/types.js'
import { parseKeySpec, subPanelPrefix } from '../../shared/keys.js'
import type { VariableStore } from '../variables.js'
import type { Logger } from '../log.js'
import { decodeDisplayFrame } from './display.js'
import { INITIAL_FETCHES, parseStatusMessage } from './status.js'
import { resolveSeat } from './racecontrol.js'
import { applyAddress, applyPort, type AddressChange } from './network.js'

const STATUS_PING_MS = 30_000
const LIVE_PING_MS = 20_000
const MAX_MISSED_PINGS = 2
const RECONNECT_MS = 5_000
/** The panel ignores a simulated press shorter than this. */
const MIN_HOLD_MS = 200
/** One volume detent moves the rendered bar about 2.5%, so smaller changes are JPEG noise. */
const VOLUME_EPSILON = 0.012
const MAX_SUB_PANEL = 4
/** How long to wait for the panel to answer a fetch or an update. */
const REPLY_TIMEOUT_MS = 5_000

export interface KeyEvent {
	panelId: string
	subPanel: number
	/** 1-based. */
	key: number
	trigger: Trigger
	/** Detents for a dial turn, signed; 0 otherwise. */
	steps: number
}

interface Message {
	topic?: string
	body?: Record<string, unknown>
}

function toBuffer(data: WebSocket.RawData): Buffer {
	if (Buffer.isBuffer(data)) return data
	if (Array.isArray(data)) return Buffer.concat(data)
	return Buffer.from(data)
}

function parseJson(text: string): Message | undefined {
	try {
		const value: unknown = JSON.parse(text)
		return typeof value === 'object' && value !== null ? (value as Message) : undefined
	} catch {
		return undefined
	}
}

/**
 * One Smart Panel: the /websocket status link and, when key monitoring is on,
 * the /live-view link that carries key, lever and dial events and the key
 * display images. Reconnects on its own and publishes variables under the
 * panel's slug.
 *
 * Emits `status` (PanelStatus) and `key` (KeyEvent).
 */
export class PanelConnection extends EventEmitter {
	private statusWs: WebSocket | null = null
	private liveWs: WebSocket | null = null
	private statusPing: NodeJS.Timeout | null = null
	private livePing: NodeJS.Timeout | null = null
	private reconnectTimer: NodeJS.Timeout | null = null
	private liveReconnectTimer: NodeJS.Timeout | null = null
	private missedStatusPings = 0
	private missedLivePings = 0
	private livePongSeen = false
	private stopped = false
	private host = ''
	private keyStates = new Map<string, KeyState>()
	/** Callers waiting for a reply topic on the status link. */
	private waiting = new Map<string, Array<(body: Record<string, unknown>) => void>>()
	private state: PanelStatus

	constructor(
		private config: PanelConfig,
		private readonly vars: VariableStore,
		private readonly log: Logger,
		private readonly scheme: () => RaceControlScheme,
	) {
		super()
		this.state = {
			id: config.id,
			link: 'disabled',
			keys: 'off',
			host: '',
			error: '',
			subPanels: [0],
			since: Date.now(),
		}
	}

	get status(): PanelStatus {
		return this.state
	}

	get slug(): string {
		return this.config.slug
	}

	start(): void {
		this.stopped = false
		if (!this.config.enabled) {
			this.setStatus({ link: 'disabled', keys: 'off', error: '' })
			this.publishLink()
			return
		}
		void this.connect()
	}

	stop(): void {
		this.stopped = true
		this.clearTimers()
		this.closeSocket(this.statusWs)
		this.closeSocket(this.liveWs)
		this.statusWs = null
		this.liveWs = null
		this.keyStates.clear()
		this.vars.clear(this.config.slug)
	}

	restart(): void {
		this.stop()
		this.start()
	}

	/**
	 * Apply edited settings. Only a change to how the panel is reached or read
	 * reconnects; renaming it or changing its watched keys does not.
	 */
	update(config: PanelConfig): void {
		const linkFields = (c: PanelConfig): string =>
			JSON.stringify([c.slug, c.target, c.port, c.enabled, c.monitorKeys, c.readDisplays])
		if (linkFields(config) === linkFields(this.config)) {
			this.config = config
			this.vars.clear(config.slug, (name) => /(^|_)key_\d+_/.test(name) && !this.isWatchedVariable(name))
			this.publishLink()
			return
		}
		this.stop()
		this.config = config
		this.state = { ...this.state, id: config.id }
		this.start()
	}

	keyState(subPanel: number, key: number): KeyState {
		return this.keyStates.get(`${subPanel}:${key}`) ?? {}
	}

	allKeyStates(): Record<string, KeyState> {
		return Object.fromEntries(this.keyStates)
	}

	isWatched(subPanel: number, key: number): boolean {
		return parseKeySpec(this.config.watchedKeys[String(subPanel)] ?? '').includes(key)
	}

	/** Whether a key variable such as `p2_key_5_muted` belongs to a key that is still watched. */
	private isWatchedVariable(name: string): boolean {
		const match = /^(?:p(\d)_)?key_(\d+)_/.exec(name)
		return match ? this.isWatched(Number(match[1] ?? 0), Number(match[2])) : true
	}

	// --- Commands -------------------------------------------------------

	/** Press keys together, hold, release together. A press toggles mute on an intercom key. */
	async pressKeys(subPanel: number, keys: number[], holdMs = 250): Promise<void> {
		if (keys.length === 0) return
		const send = (buttonState: 'Pressed' | 'Released'): Promise<void> =>
			this.sendLive(
				keys.map((key) => ({
					topic: '/LiveView/SimulateButton',
					body: { panelId: subPanel, keyId: key - 1, buttonState },
				})),
			)
		await send('Pressed')
		await new Promise((resolve) => setTimeout(resolve, Math.max(holdMs, MIN_HOLD_MS)))
		await send('Released')
	}

	/** Relative volume change. The panel has no absolute volume command. */
	async turnKeys(subPanel: number, keys: number[], steps: number): Promise<void> {
		if (steps === 0 || keys.length === 0) return
		await this.sendLive(
			keys.map((key) => ({
				topic: '/LiveView/SimulateLeverKeyRotary',
				body: { panelId: subPanel, keyId: key - 1, stepsTurned: steps },
			})),
		)
	}

	identify(on: boolean): void {
		this.sendStatus(on ? '/Identify/Enable' : '/Identify/Disable')
		this.vars.set(this.config.slug, { identify: on ? 'on' : 'off' })
	}

	/** Restart the panel. It drops off the network for about a minute and reconnects by itself. */
	reboot(): string {
		if (this.statusWs?.readyState !== WebSocket.OPEN) throw new Error(`${this.config.name} is not connected`)
		this.sendOn(this.statusWs, '/Reboot/RebootDevice', {})
		return this.config.name
	}

	/**
	 * Change one interface's address or switch it to DHCP. Changing the address
	 * the manager reaches the panel on drops the link; that counts as applied.
	 */
	async setAddress(change: AddressChange): Promise<string> {
		const { networkSettings } = await this.request('/NetworkSettings/FetchNetworkSettings')
		if (typeof networkSettings !== 'object' || networkSettings === null)
			throw new Error('panel sent no network settings')
		const updated = applyAddress(networkSettings as Record<string, unknown>, change)
		await this.sendUpdate('/NetworkSettings/UpdateNetworkSettings', { networkSettings: updated }, true)
		return `${this.config.name} ${change.interfaceId} set to ${change.dhcp ? 'DHCP' : change.ip || 'new settings'}`
	}

	/** Move a media interface onto another physical port. */
	async setMediaPort(interfaceId: string, port: string): Promise<string> {
		const { mediaPortAssignment } = await this.request('/MediaPortAssignment/FetchMediaPortAssignment')
		if (typeof mediaPortAssignment !== 'object' || mediaPortAssignment === null)
			throw new Error('panel sent no media port assignment')
		const updated = applyPort(mediaPortAssignment as Record<string, unknown>, interfaceId, port)
		await this.sendUpdate('/MediaPortAssignment/UpdateMediaPortAssignment', { mediaPortAssignment: updated }, false)
		return `${this.config.name} ${interfaceId} on ${port}`
	}

	/** Send an update and check the panel's `result`. `dropIsOk` treats a closed link as applied. */
	private async sendUpdate(topic: string, body: Record<string, unknown>, dropIsOk: boolean): Promise<void> {
		let reply: Record<string, unknown>
		try {
			reply = await this.request(topic, body)
		} catch (error) {
			if (dropIsOk && this.statusWs?.readyState !== WebSocket.OPEN) return
			throw error
		}
		if (reply.result !== undefined && reply.result !== 'Ok') throw new Error(`panel refused: ${String(reply.result)}`)
	}

	/** Send on the status link and wait for `<topic>Response`. */
	private request(topic: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
		const ws = this.statusWs
		if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`${this.config.name} is not connected`))
		const replyTopic = `${topic}Response`
		return new Promise((resolve, reject) => {
			const done = (reply: Record<string, unknown>): void => {
				clearTimeout(timer)
				ws.off('close', closed)
				resolve(reply)
			}
			const forget = (): void => {
				const list = (this.waiting.get(replyTopic) ?? []).filter((f) => f !== done)
				if (list.length) this.waiting.set(replyTopic, list)
				else this.waiting.delete(replyTopic)
			}
			const timer = setTimeout(() => {
				forget()
				ws.off('close', closed)
				reject(new Error(`no reply to ${topic}`))
			}, REPLY_TIMEOUT_MS)
			const closed = (): void => {
				clearTimeout(timer)
				forget()
				reject(new Error(`${this.config.name} disconnected`))
			}
			ws.once('close', closed)
			this.waiting.set(replyTopic, [...(this.waiting.get(replyTopic) ?? []), done])
			this.sendOn(ws, topic, body)
		})
	}

	// --- Connection -----------------------------------------------------

	private async connect(): Promise<void> {
		if (this.stopped) return
		const host = await this.resolveHost()
		if (this.stopped) return
		if (!host) {
			this.setStatus({ link: 'no_address', error: 'No session online for this seat' })
			this.publishLink()
			this.scheduleReconnect()
			return
		}
		this.host = host
		this.openStatus()
		if (this.config.monitorKeys) this.openLive()
		else this.setStatus({ keys: 'off' })
	}

	private async resolveHost(): Promise<string | undefined> {
		const { target } = this.config
		if (target.mode === 'ip') return target.host.trim() || undefined
		this.setStatus({ link: 'resolving', error: '' })
		const seat = await resolveSeat(this.scheme(), target.seat, this.config.port)
		const seatLabel = this.scheme().seats.find((s) => s.id === target.seat)?.label ?? ''
		const session = seat
			? (this.scheme().sessions.find((s) => s.id === seat.session)?.label ?? `Session ${seat.session}`)
			: ''
		this.vars.set(this.config.slug, { seat: seatLabel, session })
		return seat?.host
	}

	private openStatus(): void {
		this.setStatus({ link: 'connecting', host: this.host, error: '' })
		const ws = new WebSocket(`ws://${this.host}:${this.config.port}/websocket`, { handshakeTimeout: 5000 })
		this.statusWs = ws
		ws.on('open', () => {
			this.log.info(this.config.name, `Connected to ${this.host}`)
			this.setStatus({ link: 'connected', error: '' })
			this.publishLink()
			for (const topic of INITIAL_FETCHES) this.sendStatus(topic)
			this.missedStatusPings = 0
			this.statusPing = setInterval(() => {
				if (this.missedStatusPings >= MAX_MISSED_PINGS) {
					this.log.warn(this.config.name, 'No reply to ping, reconnecting')
					ws.terminate()
					return
				}
				this.missedStatusPings++
				this.sendStatus('/Ping')
			}, STATUS_PING_MS)
		})
		ws.on('message', (data) => this.onStatusMessage(toBuffer(data).toString('utf8')))
		ws.on('error', (error) => this.setStatus({ error: error.message }))
		ws.on('close', () => {
			if (this.statusWs !== ws) return
			if (this.statusPing) clearInterval(this.statusPing)
			this.statusPing = null
			this.statusWs = null
			if (this.stopped) return
			if (this.state.link === 'connected') this.log.warn(this.config.name, 'Disconnected')
			this.setStatus({ link: 'disconnected' })
			this.publishLink()
			// A race control seat usually drops because the session changed, so
			// close live-view too and resolve the address again.
			this.closeSocket(this.liveWs)
			this.liveWs = null
			this.scheduleReconnect()
		})
	}

	private openLive(): void {
		if (this.liveReconnectTimer) clearTimeout(this.liveReconnectTimer)
		this.liveReconnectTimer = null
		const ws = new WebSocket(`ws://${this.host}:${this.config.port}/live-view`, { handshakeTimeout: 5000 })
		this.liveWs = ws
		ws.on('open', () => {
			this.setStatus({ keys: 'connected' })
			this.publishLink()
			this.sendOn(ws, '/LiveView/SubscribePanelEvents', { panelId: 0 })
			this.sendOn(ws, '/LiveView/FetchPanelInfo', {})
			if (this.config.readDisplays) {
				for (let p = 0; p <= MAX_SUB_PANEL; p++) this.sendOn(ws, '/LiveView/RequestDisplayContent', { panelId: p })
			}
			this.missedLivePings = 0
			this.livePongSeen = false
			this.livePing = setInterval(() => {
				// Only treat silence as dead once the panel has shown it answers pings.
				if (this.livePongSeen && this.missedLivePings >= MAX_MISSED_PINGS) {
					this.log.warn(this.config.name, 'Key events stalled, reconnecting')
					ws.terminate()
					return
				}
				this.missedLivePings++
				ws.ping()
			}, LIVE_PING_MS)
		})
		ws.on('pong', () => {
			this.livePongSeen = true
			this.missedLivePings = 0
		})
		ws.on('message', (data, isBinary) => {
			const buf = toBuffer(data)
			if (isBinary || (buf.length > 4 && buf[0] !== 0x7b)) {
				if (this.config.readDisplays) this.onDisplayFrame(buf)
				return
			}
			const msg = parseJson(buf.toString('utf8'))
			if (msg) this.onLiveMessage(msg)
		})
		ws.on('error', () => undefined)
		ws.on('close', () => {
			if (this.liveWs !== ws) return
			if (this.livePing) clearInterval(this.livePing)
			this.livePing = null
			this.liveWs = null
			// Held buttons and lever positions describe a moment that has passed.
			for (const [slot, s] of this.keyStates) this.keyStates.set(slot, { ...s, lever: undefined, button: undefined })
			if (this.stopped) return
			this.setStatus({ keys: 'disconnected' })
			this.publishLink()
			if (this.statusWs?.readyState === WebSocket.OPEN) {
				this.liveReconnectTimer = setTimeout(() => this.openLive(), RECONNECT_MS)
			}
		})
	}

	private scheduleReconnect(): void {
		if (this.stopped || this.reconnectTimer) return
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null
			void this.connect()
		}, RECONNECT_MS)
	}

	private clearTimers(): void {
		for (const t of [this.reconnectTimer, this.liveReconnectTimer]) if (t) clearTimeout(t)
		for (const t of [this.statusPing, this.livePing]) if (t) clearInterval(t)
		this.reconnectTimer = this.liveReconnectTimer = this.statusPing = this.livePing = null
	}

	private closeSocket(ws: WebSocket | null): void {
		if (!ws) return
		ws.removeAllListeners()
		ws.on('error', () => undefined)
		ws.terminate()
	}

	// --- Incoming -------------------------------------------------------

	private onStatusMessage(text: string): void {
		const msg = parseJson(text)
		if (!msg?.topic) return
		if (msg.topic === '/PingResponse') {
			this.missedStatusPings = 0
			return
		}
		const waiting = this.waiting.get(msg.topic)
		if (waiting) {
			this.waiting.delete(msg.topic)
			for (const resolve of waiting) resolve(msg.body ?? {})
		}
		const update = parseStatusMessage(msg.topic, msg.body ?? {})
		this.vars.set(this.config.slug, update.variables)
		for (const topic of update.fetch) this.sendStatus(topic)
	}

	private onLiveMessage(msg: Message): void {
		const body = msg.body ?? {}
		const subPanel = Number(body.panelId ?? 0)
		const keyId = Number(body.keyId)
		switch (msg.topic) {
			case '/LiveView/ButtonStateChanged': {
				const state = String(body.buttonState ?? '')
				this.onKeyChange(subPanel, keyId + 1, { button: state }, state === 'Pressed' ? 'press' : 'release', 0)
				break
			}
			case '/LiveView/LeverStateChanged': {
				const state = String(body.leverState ?? '')
				const trigger: Trigger = state === 'Up' ? 'lever_up' : state === 'Down' ? 'lever_down' : 'lever_centre'
				// Conditions compare against Up, Down or Centre, whatever the panel calls the middle.
				const lever = trigger === 'lever_up' ? 'Up' : trigger === 'lever_down' ? 'Down' : 'Centre'
				this.onKeyChange(subPanel, keyId + 1, { lever }, trigger, 0)
				break
			}
			case '/LiveView/LeverKeyRotaryTurned': {
				const steps = Number(body.stepsTurned ?? 0)
				if (steps !== 0) this.onKeyChange(subPanel, keyId + 1, {}, 'turn', steps)
				break
			}
			case '/LiveView/FetchPanelInfoResponse': {
				const panels = Array.isArray(body.panels) ? body.panels : []
				const ids = panels
					.map((p) => Number((p as Record<string, unknown>)?.panelId))
					.filter((id) => Number.isInteger(id) && id >= 0 && id <= MAX_SUB_PANEL)
				const subPanels = [...new Set([0, ...ids])].sort((a, b) => a - b)
				this.setStatus({ subPanels })
				this.vars.set(this.config.slug, { panels: subPanels.join(',') })
				break
			}
		}
	}

	private onKeyChange(subPanel: number, key: number, change: KeyState, trigger: Trigger, steps: number): void {
		if (Number.isNaN(key) || !this.isWatched(subPanel, key)) return
		const slot = `${subPanel}:${key}`
		this.keyStates.set(slot, { ...this.keyStates.get(slot), ...change })
		const prefix = subPanelPrefix(subPanel)
		const values: Record<string, string> = { last_key: `${prefix}${key}`, last_trigger: trigger }
		if (change.button !== undefined) values[`${prefix}key_${key}_button`] = change.button
		if (change.lever !== undefined) values[`${prefix}key_${key}_lever`] = change.lever
		if (trigger === 'turn') values.last_steps = String(steps)
		this.vars.set(this.config.slug, values)
		const event: KeyEvent = { panelId: this.config.id, subPanel, key, trigger, steps }
		this.emit('key', event)
	}

	private onDisplayFrame(buf: Buffer): void {
		const frame = decodeDisplayFrame(buf)
		if (!frame) return
		const prefix = subPanelPrefix(frame.subPanel)
		const values: Record<string, string> = {}
		let muteChanged = false
		for (const decoded of frame.keys) {
			const key = decoded.keyId + 1
			if (!this.isWatched(frame.subPanel, key)) continue
			const slot = `${frame.subPanel}:${key}`
			const before = this.keyStates.get(slot) ?? {}
			const next: KeyState = { ...before, muted: decoded.muted }
			if (decoded.volume === undefined) next.volume = undefined
			else if (before.volume === undefined || Math.abs(before.volume - decoded.volume) > VOLUME_EPSILON)
				next.volume = decoded.volume
			this.keyStates.set(slot, next)
			if (before.muted !== next.muted) muteChanged = true
			values[`${prefix}key_${key}_muted`] = String(next.muted)
			values[`${prefix}key_${key}_volume`] = next.volume === undefined ? '' : String(Math.round(next.volume * 100))
		}
		if (muteChanged) {
			const muted = [...this.keyStates]
				.filter(([slot, s]) => slot.startsWith(`${frame.subPanel}:`) && s.muted)
				.map(([slot]) => Number(slot.split(':')[1]))
				.sort((a, b) => a - b)
			values[`${prefix}muted_keys`] = muted.join(',')
		}
		this.vars.set(this.config.slug, values)
	}

	// --- Outgoing -------------------------------------------------------

	private sendStatus(topic: string, body: Record<string, unknown> = {}): void {
		if (this.statusWs?.readyState === WebSocket.OPEN) this.sendOn(this.statusWs, topic, body)
	}

	private sendOn(ws: WebSocket, topic: string, body: Record<string, unknown>): void {
		try {
			ws.send(JSON.stringify({ topic, body }))
		} catch (error) {
			this.log.warn(this.config.name, `Send ${topic} failed: ${String(error)}`)
		}
	}

	/**
	 * Send live-view commands, one JSON message per frame (the panel rejects
	 * batches). Uses the open monitoring socket, or a short-lived one when key
	 * monitoring is off.
	 */
	private async sendLive(frames: Array<{ topic: string; body: Record<string, unknown> }>): Promise<void> {
		const live = this.liveWs
		if (live?.readyState === WebSocket.OPEN) {
			for (const f of frames) this.sendOn(live, f.topic, f.body)
			return
		}
		if (!this.host) throw new Error(`${this.config.name} has no address`)
		const ws = new WebSocket(`ws://${this.host}:${this.config.port}/live-view`, { handshakeTimeout: 5000 })
		try {
			await new Promise<void>((resolve, reject) => {
				ws.once('open', () => resolve())
				ws.once('error', reject)
			})
			for (const f of frames) this.sendOn(ws, f.topic, f.body)
			await new Promise((resolve) => setTimeout(resolve, 50))
		} finally {
			ws.close()
		}
	}

	// --- Status ---------------------------------------------------------

	private setStatus(patch: Partial<PanelStatus>): void {
		const next = { ...this.state, ...patch }
		const changed = (Object.keys(patch) as Array<keyof PanelStatus>).some(
			(k) => JSON.stringify(this.state[k]) !== JSON.stringify(next[k]),
		)
		if (!changed) return
		if (patch.link && patch.link !== this.state.link) next.since = Date.now()
		this.state = next
		this.emit('status', this.state)
	}

	private publishLink(): void {
		this.vars.set(this.config.slug, {
			name: this.config.name,
			link: this.state.link,
			keys: this.state.keys,
			host: this.host,
		})
	}
}
