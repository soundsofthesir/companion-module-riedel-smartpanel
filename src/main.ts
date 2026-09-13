import {
	InstanceBase,
	runEntrypoint,
	InstanceStatus,
	SomeCompanionConfigField,
	CompanionVariableValues,
} from '@companion-module/base'
import { getConfigFields, DeviceConfig } from './config.js'
import { getActions } from './actions.js'
import { getFeedbacks } from './feedbacks.js'
import { getPresets } from './presets.js'
import { getVariableDefinitions, getDefaultVariableValues, getInterfaceDefaultValues } from './variables.js'
import WebSocket from 'ws'
import * as jpeg from 'jpeg-js'
import { parseKeySpec } from './keys.js'
import { variablePrefix, ALL_PANEL_IDS } from './panels.js'
import {
	BOOTSTRAP_INTERFACES,
	DEFAULT_PORT_SPEED,
	hasIpVariable,
	interfaceVariableId,
	isMediaInterface,
	mediaInterfacesFromAssignment,
	mediaPortField,
	sortInterfaces,
} from './interfaces.js'
import { findPortByName } from './rrcs.js'
import { upgradeScripts } from './upgrades.js'
import { SITE_PROFILE } from './siteprofile.js'
import {
	DEFAULT_SCHEME,
	RACE_CONTROL_POSITIONS,
	SESSION_AUTO,
	positionVariablePrefix,
	raceControlIp,
	type RaceControlScheme,
	sessionCandidates,
	sessionLabel,
} from './racecontrol.js'

interface NetworkTarget {
	ip: string
	port?: number
}

// The panel's web UI sends a /Ping every 30 seconds; we mirror that cadence.
// Any /PingResponse resets the counter to 0. The watchdog checks the counter at
// the top of each tick before incrementing, so after MAX_MISSED_PONGS unanswered
// pings the link is torn down on the following tick — i.e. up to ~90s of genuine
// silence with this value. This catches half-open TCP connections that never
// emit a 'close' event, which is the only way the link can die silently.
const PING_INTERVAL_MS = 30000
const MAX_MISSED_PONGS = 2

// The /live-view socket carries key events. It has no application-level ping, so
// this uses a WebSocket protocol ping (RFC 6455) - the peer's socket stack answers
// it without the panel's app needing to know. A panel that changes its own IP
// sends no FIN, so without this the socket sits half-open and key monitoring stops
// silently. Kept adaptive: a missing pong is only treated as fatal once we have
// seen at least one, so a peer that ignores protocol pings degrades to the old
// behaviour rather than having healthy sockets torn down under it.
const LIVE_VIEW_PING_INTERVAL_MS = 20000
const LIVE_VIEW_MAX_MISSED_PONGS = 2

// Expansion panels announce themselves one display frame at a time. Wait this long
// after the last new panel before rebuilding variables, so a panel with expansions
// costs one rebuild instead of one per panel.
const PANEL_DISCOVERY_DEBOUNCE_MS = 1500

interface NetworkSettings {
	networkInterfaceSettings: Array<{
		interfaceId: string
		dhcpActive: boolean
		ipv4Settings: {
			ipAddress: string
			networkMaskConverted: string
			defaultGateway: string
			prefixLength: number
			dnsServer1?: string
			dnsServer2?: string
		}
		linkOperationalState?: string
	}>
}

/** ws gives a frame as a string, a Buffer, a Buffer[] or an ArrayBuffer. */
function decodeWebSocketData(data: WebSocket.Data): string {
	if (typeof data === 'string') return data
	if (Buffer.isBuffer(data)) return data.toString('utf8')
	if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
	return Buffer.from(data).toString('utf8')
}

interface WebSocketMessage {
	topic: string
	body: Record<string, unknown>
}

export class RiedelRSP1232HLInstance extends InstanceBase<DeviceConfig> {
	private ws: WebSocket | null = null
	public config: DeviceConfig = { host: '', port: 80 }
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null
	private pingTimer: ReturnType<typeof setInterval> | null = null
	private missedPongs = 0
	private interfaceIps: Map<string, string> = new Map()
	private interfaceLinkStatuses: Map<string, string> = new Map()
	/**
	 * Interfaces this panel actually has, discovered from it at connect time.
	 * Seeded with the bootstrap set so there is something to probe and show
	 * before the first responses land.
	 */
	private knownInterfaces: string[] = [...BOOTSTRAP_INTERFACES]
	/** Physical ETH port and speed currently assigned to each media interface. */
	private mediaPortAssignments: Map<string, { externalPort: string; speed: string }> = new Map()
	private networkSettings: NetworkSettings | null = null
	public identifyEnabled = false
	// Cancellation generations for in-flight identify flash sequences, keyed by
	// target ('local' for the primary connection, host IP for remote panels).
	// Bumping a key's generation cancels any flash loop running against it.
	private identifyFlashGens: Map<string, number> = new Map()
	public artistConnectionStatus = 'Unknown'
	public healthStatus = 'Unknown'
	private alarmList: unknown[] = []
	private alarmHistory: unknown[] = []
	public ptpStatus = 'Unknown'
	private ptpMaster = 'Unknown'
	public ptpDomain = 0
	public ptpHybridMode = true
	public ptpReceiverOnly = true
	public controlPanelEnabled = false
	public nmosEnabled = false
	private nmosStatus = 'Unknown'
	private wasConnected = false

	// --- Key-press monitoring via the /live-view WebSocket ---
	// The panel's /live-view socket is bidirectional: alongside the SimulateButton/
	// SimulateLever commands (see toggleKeyMuteAtIp) it *emits* LeverStateChanged and
	// ButtonStateChanged notifications for every physical key actuation. We keep a
	// second persistent connection open purely to surface those as variables/feedbacks,
	// so a real panel key press can drive Companion logic. keyId is 0-based on the wire;
	// we expose 1-based key numbers to match the mute actions.
	private liveViewWs: WebSocket | null = null
	private liveViewReconnectTimer: ReturnType<typeof setTimeout> | null = null
	private liveViewPingTimer: ReturnType<typeof setInterval> | null = null
	private liveViewMissedPongs = 0
	/** Whether this peer has ever answered a protocol ping; see LIVE_VIEW_PING_INTERVAL_MS. */
	private liveViewPongSeen = false
	private keyMonitorStatus: 'Connected' | 'Disconnected' | 'Off' = 'Off'
	private panelRefreshTimer: ReturnType<typeof setTimeout> | null = null
	private liveViewWasConnected = false
	// current state per `${panelId}:${keyId}` (0-based keyId)
	private leverStates: Map<string, string> = new Map()
	private buttonStates: Map<string, string> = new Map()

	// --- Per-key mute state, decoded from the rendered key displays ---
	// The panel exposes no mute field anywhere in its API, but it *renders* a red
	// crossed-speaker glyph in the top-right of every muted key. RequestDisplayContent
	// returns those keybank displays as JPEGs, and after SubscribePanelEvents the panel
	// pushes an updated JPEG whenever a key's rendering changes (including mute). We
	// decode the glyph region per key to recover true mute state, which lets the
	// Set Key Mute actions be idempotent instead of blindly toggling.
	// Display frames are per panel: the binary header is
	//   uint8 panelId | uint8 displayId | uint16 mimeLen | mime | JPEG
	// so an expansion panel's keys are recoverable too, keyed `${panelId}:${keyId}`.
	private mutedKeys: Map<string, boolean> = new Map() // `${panelId}:${keyId}` -> muted
	private static readonly MUTE_GRID_COLS = 8
	// Key cells are a fixed physical size, but the number of ROWS per keybank display
	// depends on the panel type: the 32-key master (RSP-1232HL) draws 8x2 cells per
	// display (1284x248), while a 16-key expansion panel (ESP-1216HL) draws 8x1
	// (1284x130). Rows are therefore derived from the frame height - hardcoding 2
	// puts every expansion key on display 1 out by +8 (key 9 decoded as key 17).
	private static readonly KEY_CELL_HEIGHT = 130
	private static readonly MUTE_RED_THRESHOLD = 0.02

	// --- Per-key volume, decoded from the same rendered key displays ---
	// Each key cell draws a filled volume bar across the lower third. There is no
	// volume field in the API either (leverKeysRotary.stepsTurned is a last-turn
	// delta that reads 0 at rest, not a position), so the rendered bar is the only
	// way to recover an absolute level. We take the rightmost bright pixel on the
	// bar row as the fill extent. An unassigned key draws no bar at all -> undefined.
	private volumeLevels: Map<string, number> = new Map() // `${panelId}:${keyId}` -> 0..1
	private static readonly VOLUME_BAR_TOP = 0.66
	private static readonly VOLUME_BAR_BOTTOM = 0.74
	private static readonly VOLUME_BAR_BRIGHT = 90
	// One detent moves the bar ~2.5% of its width, so ignore smaller wobble as JPEG noise.
	private static readonly VOLUME_EPSILON = 0.012

	// Saved mute snapshots, so a "capture now / restore later" undo is possible.
	// slot name -> (1-based keyNumber -> was muted). Held in memory only: a snapshot
	// is a within-session undo point and is intentionally not persisted across a
	// Companion restart.
	private muteSnapshots: Map<string, Map<string, boolean>> = new Map()
	private lastSnapshotSlot = ''

	// Panels present on this device, learned from FetchPanelInfo on the live-view
	// socket. Master is always 0; expansion panels appear as 1-4 when attached.
	// Used to request display content per panel and to define per-panel variables.
	private knownPanels: number[] = [0]

	// The panel's own name, as Artist knows it. Used to look this panel up in
	// Artist so the RRCS node/port do not have to be typed in by hand.
	private panelCustomName = ''
	// Discovery pulls the whole Artist port list (~5 MB), so it runs at most once
	// per session and only when the address is not already known.
	private artistDiscoveryDone = false

	// Last values actually pushed to Companion, so we only send what changed.
	// Every variable write crosses the IPC boundary into the shared Companion
	// process; a fleet of panels all re-sending 64 unchanged values on every
	// display frame adds up there, even though each module runs in its own process.
	private publishedMute: Map<string, string> = new Map()
	private publishedVolume: Map<string, string> = new Map()

	constructor(internal: unknown) {
		super(internal)
	}

	/**
	 * Reconnect delay with jitter. Without it a switch reboot drops every panel at
	 * once and they all retry in lockstep forever, hammering the network and each
	 * panel in synchronised waves - the more panels, the worse it gets.
	 */
	private reconnectDelay(): number {
		return 5000 + Math.floor(Math.random() * 2500)
	}

	async init(config: DeviceConfig): Promise<void> {
		this.config = config
		this.logSiteProfile()
		this.setActionDefinitions(getActions(this))
		this.setFeedbackDefinitions(getFeedbacks(this))
		this.setPresetDefinitions(getPresets(this.knownInterfaces))
		this.setVariableDefinitions(getVariableDefinitions())
		this.setVariableValues(getDefaultVariableValues())
		this.initWebSocket()
		this.initLiveView()
	}

	/**
	 * Say once, at init, where the race control names came from. The fallback to
	 * generic labels is deliberate, so it has to be visible - otherwise a site
	 * that has fumbled the profile path sees "Position 1" and no reason why.
	 */
	private logSiteProfile(): void {
		for (const warning of SITE_PROFILE.warnings) {
			this.log('warn', warning)
		}
		if (this.config.enableRaceControl) {
			this.log('info', `Race control addressing and names from ${SITE_PROFILE.source}`)
		}
	}

	async destroy(): Promise<void> {
		this.cancelAllIdentifyFlashes()
		this.stopPingTimer()
		if (this.panelRefreshTimer) {
			clearTimeout(this.panelRefreshTimer)
			this.panelRefreshTimer = null
		}
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer)
			this.reconnectTimer = null
		}
		if (this.ws) {
			// Drop the listeners BEFORE closing. Otherwise the 'close' handler fires
			// after this returns and schedules a fresh reconnect, so a deleted or
			// disabled connection goes on reconnecting forever. closeLiveView() below
			// already does it this way; the status socket was the odd one out.
			this.ws.removeAllListeners()
			this.ws.close()
			this.ws = null
		}
		this.closeLiveView()
	}

	async configUpdated(config: DeviceConfig): Promise<void> {
		this.cancelAllIdentifyFlashes()
		this.config = config
		this.stopPingTimer()
		// The followed position may have changed, or following may have just been
		// turned on or off, so never reconnect to a previously resolved address.
		this.followedHost = null
		this.raceControlResolved.clear()
		if (this.ws) {
			this.ws.close()
		}
		this.initWebSocket()
		this.initLiveView()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return getConfigFields()
	}

	/** True when this connection's address comes from a race control position. */
	private isFollowingPosition(): boolean {
		return this.config.enableRaceControl === true && this.config.followRaceControlPosition === true
	}

	private followedPosition(): number {
		return Number(this.config.raceControlPosition ?? 1)
	}

	private parseIpAndPort(): NetworkTarget | undefined {
		// A followed connection has no configured host - the position decides it.
		// Returning it here means every existing caller (live-view, key mute,
		// identify, the status link) follows the session with no change of its own.
		if (this.isFollowingPosition()) {
			return this.followedHost ? { ip: this.followedHost, port: this.config.port ?? 80 } : undefined
		}
		// TODO: Switch to Regex.IP when we can convert that into a RegExp object... (it will need some processing)
		const ipRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/

		if (this.config.bonjourHost) {
			const [ip, rawPort] = this.config.bonjourHost.split(':')
			const port = Number(rawPort)
			if (ip.match(ipRegex) && !isNaN(port)) {
				return {
					ip,
					port,
				}
			}
		} else if (this.config.host) {
			if (this.config.host.match(ipRegex)) {
				if (this.config.port && !isNaN(this.config.port)) {
					return {
						ip: this.config.host,
						port: this.config.port,
					}
				} else {
					return {
						ip: this.config.host,
						port: undefined,
					}
				}
			}
		}
		return undefined
	}

	/**
	 * Find the live address for the followed position, then connect to it.
	 *
	 * Resolution failing is an ordinary state, not an error: between sessions every
	 * address for a seat is dark. So it reports the reason and retries on the usual
	 * reconnect cadence rather than giving up.
	 */
	private async resolveFollowedHost(): Promise<void> {
		const position = this.followedPosition()
		this.updateStatus(InstanceStatus.Connecting, `Finding the live session for position ${position}`)
		const resolved = await this.resolveRaceControlPanel(position, SESSION_AUTO)
		if (!resolved) {
			this.updateStatus(InstanceStatus.ConnectionFailure, `No session online for position ${position}`)
			this.setVariableValues({ followed_session: 'Offline' })
			if (!this.reconnectTimer) {
				this.reconnectTimer = setTimeout(() => {
					this.reconnectTimer = null
					this.initWebSocket()
				}, this.reconnectDelay())
			}
			return
		}
		this.followedHost = resolved.ip
		this.setVariableValues({ followed_session: sessionLabel(resolved.session) })
		this.log('info', `Position ${position} is on ${sessionLabel(resolved.session)} (${resolved.ip}); connecting`)
		this.initWebSocket()
		// The live-view link is addressed the same way, so it has to be restarted
		// now that the address is known.
		this.initLiveView()
	}

	private initWebSocket(): void {
		// Following a position means the address is not known yet. Resolve it, then
		// come back here - deliberately not inlined, so the whole existing connect
		// and reconnect flow below is unchanged.
		if (this.isFollowingPosition() && !this.followedHost) {
			void this.resolveFollowedHost()
			return
		}
		this.wasConnected = false
		this.stopPingTimer()
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer)
			this.reconnectTimer = null
		}
		const target = this.parseIpAndPort()
		if (!target || !target.ip) {
			this.updateStatus(
				InstanceStatus.BadConfig,
				this.isFollowingPosition() ? 'No session online for this position' : 'No host configured',
			)
			return
		}
		if (!target.port) {
			this.updateStatus(InstanceStatus.BadConfig, 'No port configured')
			return
		}
		if (this.ws) {
			this.ws.removeAllListeners()
			this.ws.close()
			this.ws = null
		}
		const wsUrl = `ws://${target.ip}:${target.port}/websocket`
		this.log('info', `Connecting to ${wsUrl}`)
		try {
			this.ws = new WebSocket(wsUrl)
			this.ws.on('open', () => {
				this.log('info', 'WebSocket connected')
				this.updateStatus(InstanceStatus.Ok)
				this.wasConnected = true
				this.setVariableValues({ connection_status: 'Connected' })
				this.checkFeedbacks('connectionStatus')
				// Fetch initial network status and settings
				this.fetchAllNetworkStatus()
				this.fetchDeviceInfo()
				this.fetchDeviceSettings()
				this.fetchFirmwareVersion()
				this.fetchIdentifyStatus()
				this.fetchIntercomArtistName()
				this.fetchIntercomArtistConnectionStatus()
				// Fetch health, alarm, and PTP status
				this.fetchHealthStatus()
				this.fetchAlarmList()
				this.fetchPtpStatus()
				this.fetchPtpSettings()
				// Fetch control panel and NMOS status
				this.fetchControlPanelConfig()
				this.fetchNmosStatus()
				this.fetchIdentifyStatus()
				// Start keepalive once the connection is live
				this.startPingTimer()
			})
			this.ws.on('message', (data: WebSocket.Data) => {
				this.handleMessage(decodeWebSocketData(data))
			})
			this.ws.on('error', (error: Error) => {
				this.log('error', `WebSocket error: ${error.message}`)
				this.updateStatus(InstanceStatus.ConnectionFailure, error.message)
			})
			this.ws.on('close', () => {
				this.stopPingTimer()
				if (this.wasConnected) {
					this.log('warn', 'WebSocket disconnected')
					this.updateStatus(InstanceStatus.Disconnected)
				}
				this.wasConnected = false
				this.setVariableValues({ connection_status: 'Disconnected' })
				this.checkFeedbacks('connectionStatus')
				// The usual reason a followed connection drops is that the panel moved
				// to another session, so forget the address and let the reconnect
				// rediscover it. Without this it would retry a vacated address forever.
				if (this.isFollowingPosition()) {
					this.followedHost = null
					this.raceControlResolved.delete(this.followedPosition())
				}
				if (!this.reconnectTimer) {
					this.reconnectTimer = setTimeout(() => {
						this.reconnectTimer = null
						this.initWebSocket()
					}, this.reconnectDelay())
				}
			})
		} catch (error) {
			this.log('error', `Failed to create WebSocket: ${error}`)
			this.updateStatus(InstanceStatus.ConnectionFailure, String(error))
		}
	}

	// Second persistent connection to /live-view purely to receive key-press
	// notifications. It is independent of the main /websocket status link and only
	// logs at debug level so a flaky live-view socket never masks the real status.
	private initLiveView(): void {
		// Opt-in: anything other than an explicit true (including a connection
		// upgraded from an older version, which has no such setting saved) leaves
		// the panel completely untouched.
		if (this.config.enableKeyEvents !== true) {
			this.closeLiveView()
			this.publishKeyMonitorStatus('Off')
			return
		}
		this.liveViewWasConnected = false
		if (this.liveViewReconnectTimer) {
			clearTimeout(this.liveViewReconnectTimer)
			this.liveViewReconnectTimer = null
		}
		const target = this.parseIpAndPort()
		if (!target || !target.ip || !target.port) {
			return // main connection already surfaces BadConfig
		}
		if (this.liveViewWs) {
			this.liveViewWs.removeAllListeners()
			this.liveViewWs.close()
			this.liveViewWs = null
		}
		const url = `ws://${target.ip}:${target.port}/live-view`
		try {
			this.liveViewWs = new WebSocket(url)
			this.liveViewWs.on('open', () => {
				this.log('info', 'LiveView (key events) connected')
				this.liveViewWasConnected = true
				this.publishKeyMonitorStatus('Connected')
				this.startLiveViewPingTimer()
				// Subscribing makes the panel push key events *and* an updated display
				// image whenever a key's rendering changes (including mute).
				this.sendLiveView('/LiveView/SubscribePanelEvents', { panelId: 0 })
				// Ask which panels are actually attached, so we only define variables
				// and request displays for panels that exist.
				this.sendLiveView('/LiveView/FetchPanelInfo', {})
				if (this.config.enableMuteState === true) {
					// One-shot snapshot per panel so state is known before anything changes.
					// Requesting a panel that is not attached simply returns nothing.
					for (const panelId of ALL_PANEL_IDS) {
						this.sendLiveView('/LiveView/RequestDisplayContent', { panelId })
					}
				}
			})
			this.liveViewWs.on('message', (data: WebSocket.Data, isBinary: boolean) => {
				const buf = Buffer.isBuffer(data)
					? data
					: Array.isArray(data)
						? Buffer.concat(data)
						: typeof data === 'string'
							? Buffer.from(data, 'utf8')
							: Buffer.from(data)
				// Display content arrives as binary frames; everything else is JSON text.
				// 0x7b === '{' guards the case where isBinary is not supplied.
				if (isBinary || (buf.length > 4 && buf[0] !== 0x7b)) {
					if (this.config.enableMuteState === true) {
						this.handleDisplayFrame(buf)
					}
					return
				}
				this.handleLiveViewMessage(buf.toString('utf8'))
			})
			this.liveViewWs.on('pong', () => {
				this.liveViewPongSeen = true
				this.liveViewMissedPongs = 0
			})
			this.liveViewWs.on('error', (error: Error) => {
				this.log('debug', `LiveView error: ${error.message}`)
			})
			this.liveViewWs.on('close', () => {
				if (this.liveViewWasConnected) {
					this.log('debug', 'LiveView (key events) disconnected')
				}
				this.liveViewWasConnected = false
				this.publishKeyMonitorStatus('Disconnected')
				this.stopLiveViewPingTimer()
				this.forgetKeyStates()
				if (this.config.enableKeyEvents === true && !this.liveViewReconnectTimer) {
					this.liveViewReconnectTimer = setTimeout(() => {
						this.liveViewReconnectTimer = null
						this.initLiveView()
					}, this.reconnectDelay())
				}
			})
		} catch (error) {
			this.log('debug', `Failed to create LiveView WebSocket: ${error}`)
		}
	}

	/**
	 * Surface whether key monitoring is actually alive.
	 *
	 * `connection_status` only describes the main /websocket, which stays healthy
	 * independently - so when the live-view link dies the connection still shows
	 * green and key presses simply stop being recognised with nothing to see. Put
	 * this on a button and that failure becomes visible instead of silent.
	 */
	private publishKeyMonitorStatus(state: 'Connected' | 'Disconnected' | 'Off'): void {
		if (this.keyMonitorStatus === state) return
		this.keyMonitorStatus = state
		this.setVariableValues({ key_monitor_status: state })
		this.checkFeedbacks('keyMonitorActive')
	}

	/** True only while key events are actually flowing. */
	public isKeyMonitorActive(): boolean {
		return this.keyMonitorStatus === 'Connected'
	}

	public getKeyMonitorStatus(): string {
		return this.keyMonitorStatus
	}

	private startLiveViewPingTimer(): void {
		this.stopLiveViewPingTimer()
		this.liveViewMissedPongs = 0
		this.liveViewPingTimer = setInterval(() => {
			const socket = this.liveViewWs
			if (!socket || socket.readyState !== WebSocket.OPEN) return
			// Only ever act on silence from a peer we know answers pings; otherwise a
			// panel that simply ignores them would look permanently dead.
			if (this.liveViewPongSeen && this.liveViewMissedPongs >= LIVE_VIEW_MAX_MISSED_PONGS) {
				this.log('warn', 'LiveView stopped answering keepalive, reconnecting (key events were stalled)')
				socket.terminate()
				return
			}
			this.liveViewMissedPongs++
			try {
				socket.ping()
			} catch {
				// socket closing under us; the close handler will reconnect
			}
		}, LIVE_VIEW_PING_INTERVAL_MS)
	}

	private stopLiveViewPingTimer(): void {
		if (this.liveViewPingTimer) {
			clearInterval(this.liveViewPingTimer)
			this.liveViewPingTimer = null
		}
		this.liveViewMissedPongs = 0
	}

	/**
	 * Drop remembered lever/button positions.
	 *
	 * These are only ever written from live-view events, so once that link is gone
	 * they describe a moment that has passed. Keeping them is actively unsafe: a
	 * key held Down before a panel changed address would still read Down after it
	 * returned, so a single later keypress could complete a chord the operator
	 * never made. Feedbacks are rechecked so anything showing the old state clears.
	 */
	private forgetKeyStates(): void {
		if (this.leverStates.size === 0 && this.buttonStates.size === 0) return
		this.leverStates.clear()
		this.buttonStates.clear()
		this.checkFeedbacks('keyLeverState', 'keyButtonState')
	}

	private closeLiveView(): void {
		this.stopLiveViewPingTimer()
		this.forgetKeyStates()
		if (this.liveViewReconnectTimer) {
			clearTimeout(this.liveViewReconnectTimer)
			this.liveViewReconnectTimer = null
		}
		if (this.liveViewWs) {
			this.liveViewWs.removeAllListeners()
			this.liveViewWs.close()
			this.liveViewWs = null
		}
		this.liveViewWasConnected = false
	}

	private sendLiveView(topic: string, body: Record<string, unknown>): void {
		if (!this.liveViewWs || this.liveViewWs.readyState !== WebSocket.OPEN) return
		try {
			this.liveViewWs.send(JSON.stringify({ topic, body }))
		} catch (error) {
			this.log('debug', `LiveView send failed: ${error}`)
		}
	}

	// Decode a pushed display frame and recover per-key mute state and volume.
	// Frame layout: uint8 panelId | uint8 displayId | uint16 mimeLen | mime | <image bytes>
	// Display 0 = keys 1-16, display 1 = keys 17-32 (8 cols x 2 rows each).
	// Display 2 is the centre info screen and carries no key cells.
	// panelId identifies which panel the frame came from, so expansion panels
	// (1-4) decode exactly like the master. Reading the first two bytes as one
	// uint16 happens to work for the master panel only, because panelId 0 leaves
	// the value equal to displayId - every expansion frame would be discarded.
	private handleDisplayFrame(buf: Buffer): void {
		if (buf.length < 6) return
		const panelId = buf.readUInt8(0)
		const displayId = buf.readUInt8(1)
		const mimeLen = buf.readUInt16BE(2)
		if (buf.length < 4 + mimeLen) return
		const mime = buf.subarray(4, 4 + mimeLen).toString('ascii')
		if (!mime.includes('jp')) return // image/jpg or image/jpeg
		if (displayId !== 0 && displayId !== 1) return // keybank displays only
		this.notePanelSeen(panelId)
		const payload = buf.subarray(4 + mimeLen)
		let img: jpeg.RawImageData<Uint8Array>
		try {
			img = jpeg.decode(payload, { useTArray: true })
		} catch (error) {
			// Say WHICH frame failed and what it actually looked like. The bare error
			// ("SOI not found") only says the payload did not start where a JPEG
			// should, which on its own is not enough to tell a truncated frame from a
			// header we are not accounting for.
			const head = [...payload.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join(' ')
			this.log(
				'debug',
				`Display decode failed on panel ${panelId} display ${displayId}: ${error} ` +
					`(mime="${mime}", payload ${payload.length} bytes, starts ${head || 'empty'}; ` +
					`a JPEG should start ff d8)`,
			)
			return
		}
		const cols = RiedelRSP1232HLInstance.MUTE_GRID_COLS
		const rows = Math.max(1, Math.round(img.height / RiedelRSP1232HLInstance.KEY_CELL_HEIGHT))
		const cw = img.width / cols
		const ch = img.height / rows
		// Keys per display follows the grid, so display 1 starts at key 17 on the
		// master (8x2) but at key 9 on an expansion panel (8x1).
		const baseKey = displayId * cols * rows
		let changed = false
		let volumeChanged = false
		for (let row = 0; row < rows; row++) {
			for (let col = 0; col < cols; col++) {
				const keyId = baseKey + row * cols + col
				const x0 = col * cw
				const y0 = row * ch
				// the mute glyph sits in the top-right corner of the key cell
				const frac = this.glyphFraction(
					img,
					Math.floor(x0 + cw * 0.72),
					Math.floor(y0 + ch * 0.02),
					Math.floor(x0 + cw * 0.99),
					Math.floor(y0 + ch * 0.3),
				)
				const muted = frac > RiedelRSP1232HLInstance.MUTE_RED_THRESHOLD
				const slot = `${panelId}:${keyId}`
				if (this.mutedKeys.get(slot) !== muted) changed = true
				this.mutedKeys.set(slot, muted)

				const level = this.barFraction(img, x0, y0, cw, ch)
				const previous = this.volumeLevels.get(slot)
				if (level === undefined) {
					if (previous !== undefined) {
						this.volumeLevels.delete(slot)
						volumeChanged = true
					}
				} else if (previous === undefined || Math.abs(previous - level) > RiedelRSP1232HLInstance.VOLUME_EPSILON) {
					this.volumeLevels.set(slot, level)
					volumeChanged = true
				}
			}
		}
		if (changed) this.publishMuteState()
		if (volumeChanged) this.publishVolumeState()
	}

	// Fraction of strongly-red pixels in a box. The mute glyph is bright red on both
	// the dark and the light ("active") key backgrounds, so this separates cleanly.
	private glyphFraction(img: jpeg.RawImageData<Uint8Array>, xs: number, ys: number, xe: number, ye: number): number {
		const x1 = Math.max(0, xs)
		const y1 = Math.max(0, ys)
		const x2 = Math.min(img.width, xe)
		const y2 = Math.min(img.height, ye)
		let hits = 0
		let total = 0
		for (let y = y1; y < y2; y++) {
			for (let x = x1; x < x2; x++) {
				const o = (y * img.width + x) * 4
				const r = img.data[o]
				const g = img.data[o + 1]
				const b = img.data[o + 2]
				total++
				if (r > 140 && r - g > 60 && r - b > 40) hits++
			}
		}
		return total > 0 ? hits / total : 0
	}

	// Fill extent of a key's volume bar, as a fraction of the cell width, or undefined
	// when the key draws no bar (unassigned key). Scans the bar rows for the rightmost
	// bright pixel: the bar is drawn bright up to the level and dark beyond it.
	private barFraction(
		img: jpeg.RawImageData<Uint8Array>,
		cellX: number,
		cellY: number,
		cellW: number,
		cellH: number,
	): number | undefined {
		const y1 = Math.max(0, Math.floor(cellY + cellH * RiedelRSP1232HLInstance.VOLUME_BAR_TOP))
		const y2 = Math.min(img.height, Math.floor(cellY + cellH * RiedelRSP1232HLInstance.VOLUME_BAR_BOTTOM))
		// Skip the cell's own border on both sides, which is bright on a selected key.
		const x1 = Math.max(0, Math.floor(cellX + cellW * 0.05))
		const x2 = Math.min(img.width, Math.floor(cellX + cellW * 0.97))
		let rightmost = -1
		for (let x = x1; x < x2; x++) {
			for (let y = y1; y < y2; y++) {
				const o = (y * img.width + x) * 4
				const mean = (img.data[o] + img.data[o + 1] + img.data[o + 2]) / 3
				if (mean > RiedelRSP1232HLInstance.VOLUME_BAR_BRIGHT) {
					rightmost = x
					break
				}
			}
		}
		if (rightmost < 0) return undefined
		return (rightmost - cellX) / cellW
	}

	private publishVolumeState(): void {
		const values: CompanionVariableValues = {}
		for (const panelId of this.knownPanels) {
			const prefix = variablePrefix(panelId)
			const summary: string[] = []
			for (let keyId = 0; keyId < 32; keyId++) {
				const slot = `${panelId}:${keyId}`
				const level = this.volumeLevels.get(slot)
				const text = level === undefined ? '' : String(Math.round(level * 100))
				if (this.publishedVolume.get(slot) !== text) {
					values[`${prefix}key_${keyId + 1}_volume`] = text
					this.publishedVolume.set(slot, text)
				}
				if (text !== '') summary.push(`${keyId + 1}:${text}`)
			}
			values[`${prefix}volume_levels`] = summary.join(',')
		}
		this.setVariableValues(values)
		this.checkFeedbacks('keyVolume')
	}

	private publishMuteState(): void {
		const values: CompanionVariableValues = {}
		for (const panelId of this.knownPanels) {
			const prefix = variablePrefix(panelId)
			const mutedList: number[] = []
			for (let keyId = 0; keyId < 32; keyId++) {
				const slot = `${panelId}:${keyId}`
				const muted = this.mutedKeys.get(slot)
				const text = muted === undefined ? '' : muted ? 'true' : 'false'
				if (this.publishedMute.get(slot) !== text) {
					values[`${prefix}key_${keyId + 1}_muted`] = text
					this.publishedMute.set(slot, text)
				}
				if (muted) mutedList.push(keyId + 1)
			}
			values[`${prefix}muted_keys`] = mutedList.join(',')
			values[`${prefix}muted_count`] = String(mutedList.length)
		}
		this.setVariableValues(values)
		// A restore button's "differs from snapshot" styling depends on live mute state.
		this.checkFeedbacks('keyMuted', 'muteSnapshotDiffers')
	}

	private handleLiveViewMessage(message: string): void {
		let data: WebSocketMessage
		try {
			data = JSON.parse(message)
		} catch {
			return
		}
		const topic = data.topic
		const body = data.body ?? {}
		if (topic === '/LiveView/LeverStateChanged') {
			const panelId = Number(body.panelId ?? 0)
			const keyId = Number(body.keyId)
			const leverState = typeof body.leverState === 'string' ? body.leverState : ''
			if (Number.isNaN(keyId)) return
			this.leverStates.set(`${panelId}:${keyId}`, leverState)
			this.setVariableValues({
				last_lever_panel: String(panelId),
				last_lever_key: String(keyId + 1), // expose 1-based to match the mute actions
				last_lever_state: leverState,
			})
			this.checkFeedbacks('keyLeverState')
		} else if (topic === '/LiveView/ButtonStateChanged') {
			const panelId = Number(body.panelId ?? 0)
			const keyId = Number(body.keyId)
			const buttonState = typeof body.buttonState === 'string' ? body.buttonState : ''
			if (Number.isNaN(keyId)) return
			this.buttonStates.set(`${panelId}:${keyId}`, buttonState)
			this.setVariableValues({
				last_button_panel: String(panelId),
				last_button_key: String(keyId + 1),
				last_button_state: buttonState,
			})
			this.checkFeedbacks('keyButtonState')
		} else if (topic === '/LiveView/FetchPanelInfoResponse') {
			// { panels: [{ panelId, panelType, customName, firmwareVersion }, ...] }
			const panels = Array.isArray(body.panels) ? body.panels : []
			const ids = panels
				.map((p) => (typeof p === 'object' && p !== null ? Number((p as Record<string, unknown>).panelId) : NaN))
				.filter((id) => Number.isInteger(id) && id >= 0)
			const master = panels.find(
				(p) => typeof p === 'object' && p !== null && Number((p as Record<string, unknown>).panelId) === 0,
			) as Record<string, unknown> | undefined
			if (typeof master?.customName === 'string' && master.customName) {
				this.panelCustomName = master.customName
				// Now that the panel's name is known, fill in its Artist address if
				// it has not been set. Best-effort: a failure just logs.
				void this.autoDiscoverArtistAddress()
			}
			if (ids.length > 0) {
				const merged = [...new Set([0, ...ids])].sort((a, b) => a - b)
				if (merged.join(',') !== this.knownPanels.join(',')) {
					this.knownPanels = merged
					this.refreshPanelVariables()
				}
			}
		} else if (topic === '/LiveView/LeverKeyRotaryTurned') {
			const panelId = Number(body.panelId ?? 0)
			const keyId = Number(body.keyId)
			const steps = Number(body.stepsTurned ?? 0)
			if (Number.isNaN(keyId) || steps === 0) return
			this.setVariableValues({
				last_rotary_panel: String(panelId),
				last_rotary_key: String(keyId + 1),
				last_rotary_steps: String(steps),
			})
			this.applyRotaryGang(panelId, keyId, steps)
		}
		// Other /live-view topics (e.g. LeverKeyLedRingStateChanged) are high-frequency
		// ring-colour updates we intentionally ignore.
	}

	/**
	 * Ganged volume trim: when the configured source key's encoder is turned, pass the
	 * same relative step to every target key, so a group of conferences moves together
	 * and keeps its existing balance.
	 *
	 * Sent on the already-open live-view socket rather than a fresh connection - a spin
	 * emits a burst of detents and a connect per detent would lag badly.
	 */
	private applyRotaryGang(panelId: number, keyId: number, steps: number): void {
		if (this.config.enableRotaryGang !== true) return
		if (panelId !== Number(this.config.gangSourcePanel ?? 0)) return
		if (keyId !== Number(this.config.gangSourceKey ?? 1) - 1) return

		const targetPanel = Number(this.config.gangTargetPanel ?? 0)
		const targets = parseKeySpec(String(this.config.gangTargetKeys ?? ''))
		if (targets.length === 0) return

		const socket = this.liveViewWs
		if (!socket || socket.readyState !== WebSocket.OPEN) {
			this.log('debug', 'Rotary gang: live-view socket not open, dropping step')
			return
		}
		let sent = 0
		for (const keyNumber of targets) {
			// Never echo a step back to the source key: the panel would broadcast that
			// as another LeverKeyRotaryTurned and we would gang off our own output.
			if (targetPanel === panelId && keyNumber - 1 === keyId) continue
			socket.send(
				JSON.stringify({
					topic: '/LiveView/SimulateLeverKeyRotary',
					body: { panelId: targetPanel, keyId: keyNumber - 1, stepsTurned: steps },
				}),
			)
			sent++
		}
		this.log('debug', `Rotary gang: ${steps > 0 ? '+' : ''}${steps} to ${sent} key(s) on panel ${targetPanel}`)
	}

	private handleMessage(message: string): void {
		try {
			const data = JSON.parse(message) as WebSocketMessage
			const topic = data.topic

			// Handle keepalive before logging so the 30s ping/pong doesn't flood
			// the debug log and bury genuine message traces.
			if (topic === '/PingResponse') {
				// The panel is alive; reset the keepalive watchdog.
				this.missedPongs = 0
				return
			}

			this.log('debug', `Received topic: ${topic}`)
			this.log('debug', `Received: ` + JSON.stringify(data))

			if (topic === '/NetworkStatus/FetchNetworkStatusResponse') {
				const body = data.body as {
					interfaceId?: string
					ipv4Status?: { ipAddress?: string }
					macAddress?: string
				}
				const interfaceId = body.interfaceId
				const ipAddress = body.ipv4Status?.ipAddress
				const macAddress = body.macAddress
				if (interfaceId && ipAddress) {
					this.interfaceIps.set(interfaceId, ipAddress)
					// Only publish for interfaces we declared a variable for; an
					// unrecognised id would otherwise set a variable Companion
					// never heard of.
					if (hasIpVariable(interfaceId)) {
						this.setVariableValues({ [interfaceVariableId(interfaceId, 'ip')]: ipAddress })
					}
					this.checkFeedbacks('interfaceIp')
				}
				// The panel reports a MAC per interface, so pin the unqualified
				// `mac_address` to Media1 rather than letting whichever reply landed
				// last win, which made it non-deterministic.
				if (macAddress && interfaceId === 'Media1') {
					this.setVariableValues({ mac_address: macAddress })
				}
				if (interfaceId && macAddress && this.knownInterfaces.includes(interfaceId)) {
					this.setVariableValues({ [interfaceVariableId(interfaceId, 'mac_address')]: macAddress })
				}
			} else if (topic === '/NetworkStatus/FetchNetworkLinkStatusResponse') {
				const body = data.body as {
					interfaceId?: string
					linkStatus?: string
				}
				const interfaceId = body.interfaceId
				const linkStatus = body.linkStatus
				if (interfaceId && linkStatus) {
					this.interfaceLinkStatuses.set(interfaceId, linkStatus)
					if (this.knownInterfaces.includes(interfaceId)) {
						this.setVariableValues({ [interfaceVariableId(interfaceId, 'link_status')]: linkStatus })
					}
					this.checkFeedbacks('interfaceLinkStatus')
				}
			} else if (topic === '/MediaPortAssignment/FetchMediaPortAssignmentResponse') {
				// The panel sends one `media<n>ExternalPort` / `media<n>Speed` pair per
				// media port it actually has, so the key set names the media
				// interfaces - two on an RSP-1232HL, more on a bigger model.
				const body = data.body as { mediaPortAssignment?: Record<string, unknown> }
				const assignment = body.mediaPortAssignment
				if (assignment) {
					const mediaInterfaces = mediaInterfacesFromAssignment(assignment)
					this.noteInterfacesSeen(mediaInterfaces)
					const variableUpdates: Record<string, string> = {}
					for (const id of mediaInterfaces) {
						const externalPort = assignment[mediaPortField(id, 'ExternalPort')]
						const speed = assignment[mediaPortField(id, 'Speed')]
						if (typeof externalPort === 'string' && externalPort)
							variableUpdates[interfaceVariableId(id, 'external_port')] = externalPort
						if (typeof speed === 'string' && speed) variableUpdates[interfaceVariableId(id, 'speed')] = speed
						this.mediaPortAssignments.set(id, {
							externalPort: typeof externalPort === 'string' ? externalPort : '',
							speed: typeof speed === 'string' ? speed : DEFAULT_PORT_SPEED,
						})
					}
					this.setVariableValues(variableUpdates)
					this.checkFeedbacks('mediaExternalPort')
				}
			} else if (topic === '/DeviceInfo/FetchDeviceInfoResponse') {
				const body = data.body as {
					deviceName?: string
					firmwareVersion?: string
					deviceInfo?: {
						headsetAConnectorType?: string
						headsetBConnectorType?: string
						panelType?: string
						serialNumber?: string
					}
				}
				const updates: Record<string, string> = {}
				if (body.deviceName) updates.device_name = body.deviceName
				if (body.firmwareVersion) updates.firmware_version = body.firmwareVersion
				if (body.deviceInfo) {
					if (body.deviceInfo.headsetAConnectorType)
						updates.headset_a_connector_type = body.deviceInfo.headsetAConnectorType
					if (body.deviceInfo.headsetBConnectorType)
						updates.headset_b_connector_type = body.deviceInfo.headsetBConnectorType
					if (body.deviceInfo.panelType) updates.panel_type = body.deviceInfo.panelType
					if (body.deviceInfo.serialNumber) updates.serial_number = body.deviceInfo.serialNumber
				}
				this.setVariableValues(updates)
			} else if (topic === '/DeviceSettings/FetchDeviceSettingsResponse') {
				const body = data.body as {
					deviceName?: string
				}
				const updates: Record<string, string> = {}
				if (body.deviceName) updates.device_name = body.deviceName
				this.setVariableValues(updates)
			} else if (topic === '/FirmwareUpdater/FetchFirmwareVersionResponse') {
				const body = data.body as {
					version?: string
				}
				const updates: Record<string, string> = {}
				if (body.version) updates.firmware_version = body.version
				this.setVariableValues(updates)
			} else if (topic === '/Identify/FetchStatusResponse') {
				const body = data.body as {
					isEnabled?: boolean
				}
				if (body.isEnabled !== undefined) {
					this.identifyEnabled = body.isEnabled
					this.setVariableValues({
						identify_enabled: this.identifyEnabled ? 'Yes' : 'No',
					})
					this.checkFeedbacks('identifyEnabled')
					this.log('info', `Identify enabled: ${this.identifyEnabled}`)
				}
			} else if (topic === '/Identify/StatusChanged') {
				this.fetchIdentifyStatus()
			} else if (topic === '/NetworkSettings/FetchNetworkSettingsResponse') {
				const body = data.body as { networkSettings?: NetworkSettings }
				this.networkSettings = body.networkSettings || null
				this.log('info', `Network settings received: ${this.networkSettings ? 'OK' : 'null'}`)
				// Authoritative list of every configurable interface on this panel.
				// Expansion links never appear here, which is why they stay in the
				// bootstrap set.
				const declared = (this.networkSettings?.networkInterfaceSettings ?? [])
					.map((iface) => iface.interfaceId)
					.filter((id): id is string => typeof id === 'string' && id.length > 0)
				this.noteInterfacesSeen(declared)
			} else if (topic === '/MediaPortAssignment/UpdateMediaPortAssignmentResponse') {
				// The panel reports the outcome here - confirmed 'Ok' on hardware.
				// Without checking it a rejected change would look like a success and
				// only the re-fetch below would quietly contradict it.
				const result = (data.body as { result?: string }).result
				if (result && result !== 'Ok') {
					this.log('error', `Media port assignment rejected by the panel: ${result}`)
				} else {
					this.log('info', 'Media port assignment updated')
				}
				this.fetchMediaPortAssignment()
			} else if (topic === '/NetworkSettings/UpdateNetworkSettingsResponse') {
				const result = (data.body as { result?: string }).result
				if (result && result !== 'Ok') {
					this.log('error', `Network settings rejected by the panel: ${result}`)
				} else {
					this.log('info', 'Network settings updated successfully')
				}
				// Immediately fetch fresh network settings, status, link state and
				// port assignment - all of it is stale the moment an address changes.
				this.fetchAllNetworkStatus()
			} else if (topic === '/NetworkStatus/NetworkStatusChanged') {
				this.log('info', 'Network status changed')
				const body = data.body as {
					interfaceId?: string
				}
				if (body.interfaceId) {
					this.fetchNetworkStatus(body.interfaceId)
					// Update link status too just in case
					this.fetchNetworkLinkStatus(body.interfaceId)
					// Update media port assignment too just in case
					this.fetchMediaPortAssignment()
				}
			} else if (topic === '/Intercom/FetchArtistConnectionStatusResponse') {
				const body = data.body as { connectionStatus?: string }
				if (body.connectionStatus) {
					this.artistConnectionStatus = body.connectionStatus
					this.setVariableValues({ artist_connection_status: this.artistConnectionStatus })
					this.checkFeedbacks('artistConnectionStatus', 'artistConnectionStatusDisplay')
					this.log('info', `Artist connection status: ${this.artistConnectionStatus}`)
				}
			} else if (topic === '/Intercom/FetchArtistNameResponse') {
				const body = data.body as {
					artistName?: string
				}
				const updates: Record<string, string> = {}
				if (body.artistName) updates.artist_name = body.artistName
				this.setVariableValues(updates)
			} else if (topic === '/StatusInfo/FetchHealthStatusResponse') {
				const body = data.body as { healthStatus?: string }
				if (body.healthStatus) {
					this.healthStatus = body.healthStatus
					this.setVariableValues({ health_status: this.healthStatus })
					this.checkFeedbacks('healthStatus', 'healthStatusDisplay')
					this.log('info', `Health status: ${this.healthStatus}`)
				}
			} else if (topic === '/StatusInfo/HealthStatusChanged') {
				const body = data.body as { healthStatus?: string }
				if (body.healthStatus) {
					this.healthStatus = body.healthStatus
					this.setVariableValues({ health_status: this.healthStatus })
					this.checkFeedbacks('healthStatus', 'healthStatusDisplay')
				}
			} else if (topic === '/StatusInfo/FetchAlarmListResponse') {
				const body = data.body as { alarmList?: unknown[] }
				if (body.alarmList) {
					this.alarmList = body.alarmList
					this.setVariableValues({
						alarm_count: String(this.alarmList.length),
					})
					this.checkFeedbacks('alarmCount', 'alarmCountDisplay')
					this.log('info', `Alarm count: ${this.alarmList.length}`)
				}
			} else if (topic === '/StatusInfo/AlarmListChanged') {
				this.fetchAlarmList()
			} else if (topic === '/StatusInfo/FetchAlarmHistoryResponse') {
				const body = data.body as { alarmHistory?: unknown[] }
				if (body.alarmHistory) {
					this.alarmHistory = body.alarmHistory
					this.log('info', `Alarm history received: ${this.alarmHistory.length} entries`)
				}
			} else if (topic === '/Ptp/FetchPtpStatusResponse') {
				const body = data.body as {
					ptpStatus?: string
					timeTransmitter?: string
				}
				if (body.ptpStatus) {
					this.ptpStatus = body.ptpStatus
					this.setVariableValues({ ptp_status: this.ptpStatus })
					this.checkFeedbacks('ptpStatus', 'ptpStatusDisplay')
					this.log('info', `PTP status: ${this.ptpStatus}`)
				}
				if (body.timeTransmitter) {
					this.ptpMaster = body.timeTransmitter
					this.setVariableValues({ ptp_master: this.ptpMaster })
				}
			} else if (topic === '/Ptp/PtpStatusChanged') {
				this.fetchPtpStatus()
			} else if (topic === '/Ptp/FetchPtpSettingsResponse') {
				const body = data.body as {
					domain?: number
					hybridMode?: boolean
					timeReceiverOnly?: boolean
				}
				if (body.domain !== undefined) {
					this.ptpDomain = body.domain
					this.setVariableValues({ ptp_domain: String(this.ptpDomain) })
				}
				if (body.hybridMode !== undefined) {
					this.ptpHybridMode = body.hybridMode
					this.setVariableValues({
						ptp_hybrid_mode: this.ptpHybridMode ? 'Enabled' : 'Disabled',
					})
				}
				if (body.timeReceiverOnly !== undefined) {
					this.ptpReceiverOnly = body.timeReceiverOnly
					this.setVariableValues({
						ptp_receiver_only: this.ptpReceiverOnly ? 'Yes' : 'No',
					})
				}
			} else if (topic === '/Ptp/UpdatePtpSettingsResponse') {
				this.log('info', 'PTP settings updated successfully')
				this.fetchPtpSettings()
			} else if (topic === '/Ptp/PtpSettingsChanged') {
				this.fetchPtpSettings()
			} else if (topic === '/ControlPanelApp/FetchConfigResponse') {
				const body = data.body as {
					enabled?: boolean
					controlPanelAppConfig?: { isEnabled?: boolean }
				}
				if (body.enabled !== undefined) {
					this.controlPanelEnabled = body.enabled
					this.setVariableValues({
						control_panel_enabled: this.controlPanelEnabled ? 'Yes' : 'No',
					})
					this.checkFeedbacks('controlPanelEnabled')
					this.log('info', `Control panel enabled: ${this.controlPanelEnabled}`)
				} else if (body.controlPanelAppConfig !== undefined && body.controlPanelAppConfig.isEnabled !== undefined) {
					this.controlPanelEnabled = body.controlPanelAppConfig.isEnabled
					this.setVariableValues({
						control_panel_enabled: this.controlPanelEnabled ? 'Yes' : 'No',
					})
					this.checkFeedbacks('controlPanelEnabled')
					this.log('info', `Control panel enabled: ${this.controlPanelEnabled}`)
				}
			} else if (topic === '/ControlPanelApp/ConfigChanged') {
				this.fetchControlPanelConfig()
			} else if (topic === '/Nmos/FetchStatusResponse') {
				const body = data.body as {
					enabled?: boolean
					status?: string
					isEnabled?: boolean
				}
				if (body.enabled !== undefined) {
					this.nmosEnabled = body.enabled
					this.setVariableValues({
						nmos_enabled: this.nmosEnabled ? 'Yes' : 'No',
					})
					this.checkFeedbacks('nmosEnabled')
				} else if (body.isEnabled !== undefined) {
					this.nmosEnabled = body.isEnabled
					this.setVariableValues({
						nmos_enabled: this.nmosEnabled ? 'Yes' : 'No',
					})
					this.checkFeedbacks('nmosEnabled')
				}
				// TODO(Peter): Is NMOS state the same as status?
				// {"body":{"isEnabled":false,"state":"Undefined"},"topic":"/Nmos/FetchStatusResponse"}
				if (body.status) {
					this.nmosStatus = body.status
					this.setVariableValues({ nmos_status: this.nmosStatus })
				}
			} else {
				this.log('info', `Unhandled topic: ${topic}`)
			}
		} catch (error) {
			this.log('error', `Failed to parse message: ${error}`)
		}
	}

	public sendMessage(topic: string, body: Record<string, unknown> = {}): void {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
			this.log('warn', 'WebSocket not connected')
			return
		}
		const message = JSON.stringify({ topic, body })
		this.ws.send(message)
		// /Ping is sent every 30s; skip logging it to avoid debug-log noise.
		if (topic !== '/Ping') {
			this.log('debug', `Sent: ${topic}`)
		}
	}

	// Keepalive: periodically send /Ping and watch for /PingResponse. If the panel
	// stops responding we forcibly tear down the socket so the existing 'close'
	// handler schedules a reconnect — this is what detects a silently dropped link.
	private startPingTimer(): void {
		this.stopPingTimer()
		this.missedPongs = 0
		this.pingTimer = setInterval(() => {
			if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
				return
			}
			if (this.missedPongs >= MAX_MISSED_PONGS) {
				this.log('warn', `No /PingResponse after ${this.missedPongs} pings, treating connection as dead`)
				this.updateStatus(InstanceStatus.Disconnected, 'No response to ping')
				this.ws.terminate()
				return
			}
			this.missedPongs++
			this.sendMessage('/Ping', {})
		}, PING_INTERVAL_MS)
	}

	private stopPingTimer(): void {
		if (this.pingTimer) {
			clearInterval(this.pingTimer)
			this.pingTimer = null
		}
		this.missedPongs = 0
	}

	// Network methods
	public async setIpAddress(
		interfaceId: string,
		ipAddress: string,
		subnetMask: string,
		gateway: string,
		prefixLength: number,
		dhcp: boolean,
	): Promise<void> {
		if (!this.networkSettings) {
			this.log('warn', 'Current network settings not available, fetching...')
			this.fetchNetworkSettings()
			await new Promise((resolve) => setTimeout(resolve, 1000))
			if (!this.networkSettings) {
				this.log('error', 'Failed to fetch current network settings')
				return
			}
		}
		const updatedSettings = JSON.parse(JSON.stringify(this.networkSettings)) as NetworkSettings
		const targetInterface = updatedSettings.networkInterfaceSettings.find((iface) => iface.interfaceId === interfaceId)
		if (!targetInterface) {
			this.log('error', `Interface ${interfaceId} not found`)
			return
		}
		targetInterface.dhcpActive = dhcp
		targetInterface.ipv4Settings.ipAddress = ipAddress
		targetInterface.ipv4Settings.networkMaskConverted = subnetMask
		targetInterface.ipv4Settings.defaultGateway = gateway
		targetInterface.ipv4Settings.prefixLength = prefixLength
		this.sendMessage('/NetworkSettings/UpdateNetworkSettings', {
			networkSettings: updatedSettings,
		})
		// Immediately invalidate the local network settings once we've changed anything as they will be stale
		this.networkSettings = null
	}

	public fetchNetworkStatus(interfaceId: string): void {
		this.sendMessage('/NetworkStatus/FetchNetworkStatus', { interfaceId })
	}

	public fetchNetworkLinkStatus(interfaceId: string): void {
		this.sendMessage('/NetworkStatus/FetchNetworkLinkStatus', { interfaceId })
	}

	public fetchNetworkSettings(): void {
		this.sendMessage('/NetworkSettings/FetchNetworkSettings', {})
	}

	public fetchMediaPortAssignment(): void {
		this.sendMessage('/MediaPortAssignment/FetchMediaPortAssignment', {})
	}

	/**
	 * Map a media interface onto a physical ETH port.
	 *
	 * The panel replaces the whole assignment block, so every media interface
	 * has to be sent every time - omitting one would clear it. We therefore
	 * merge the requested change over the assignments last read back, exactly
	 * as the panel's own UI does.
	 */
	public setMediaPortAssignment(interfaceId: string, externalPort: string, speed: string): void {
		if (!this.mediaPortAssignments.has(interfaceId)) {
			this.log('warn', `Media interface ${interfaceId} is not present on this panel`)
			return
		}
		const mediaPortAssignment: Record<string, string> = {}
		for (const [id, current] of this.mediaPortAssignments) {
			const isTarget = id === interfaceId
			mediaPortAssignment[mediaPortField(id, 'ExternalPort')] = isTarget ? externalPort : current.externalPort
			mediaPortAssignment[mediaPortField(id, 'Speed')] = isTarget ? speed || DEFAULT_PORT_SPEED : current.speed
		}
		this.log('info', `Assigning ${interfaceId} to ${externalPort}`)
		this.sendMessage('/MediaPortAssignment/UpdateMediaPortAssignment', { mediaPortAssignment })
	}

	/**
	 * Refresh every network reading in one go: address and MAC, link state,
	 * the settings block that setIpAddress edits, and the media port assignment.
	 *
	 * Covers whatever this panel reported having. The two fetches at the end
	 * are also what drives discovery, so this doubles as the rescan.
	 */
	public fetchAllNetworkStatus(): void {
		for (const interfaceId of this.knownInterfaces) {
			this.fetchNetworkStatus(interfaceId)
			this.fetchNetworkLinkStatus(interfaceId)
		}
		this.fetchNetworkSettings()
		this.fetchMediaPortAssignment()
	}

	// Device methods
	public rebootDevice(): void {
		this.sendMessage('/Reboot/RebootDevice', {})
	}

	public fetchDeviceInfo(): void {
		this.sendMessage('/DeviceInfo/FetchDeviceInfo', {})
	}

	public fetchDeviceSettings(): void {
		this.sendMessage('/DeviceSettings/FetchDeviceSettings', {})
	}

	public fetchFirmwareVersion(): void {
		this.sendMessage('/FirmwareUpdater/FetchFirmwareVersion', {})
	}

	// Artist methods
	public fetchIntercomArtistName(): void {
		this.sendMessage('/Intercom/FetchArtistName', {})
	}

	public fetchIntercomArtistConnectionStatus(): void {
		this.sendMessage('/Intercom/FetchArtistConnectionStatus', {})
	}

	// Health and Alarm methods
	public fetchHealthStatus(): void {
		this.sendMessage('/StatusInfo/FetchHealthStatus', {})
	}

	public fetchAlarmList(): void {
		this.sendMessage('/StatusInfo/FetchAlarmList', {})
	}

	public fetchAlarmHistory(): void {
		this.sendMessage('/StatusInfo/FetchAlarmHistory', {})
	}

	// PTP methods
	public fetchPtpStatus(): void {
		this.sendMessage('/Ptp/FetchPtpStatus', {})
	}

	public fetchPtpSettings(): void {
		this.sendMessage('/Ptp/FetchPtpSettings', {})
	}

	public updatePtpSettings(domain: number, hybridMode: boolean, timeReceiverOnly: boolean): void {
		this.sendMessage('/Ptp/UpdatePtpSettings', {
			domain,
			hybridMode,
			timeReceiverOnly,
		})
	}

	// Control Panel methods
	public fetchControlPanelConfig(): void {
		this.sendMessage('/ControlPanelApp/FetchConfig', {})
	}

	public enableControlPanel(): void {
		this.sendMessage('/ControlPanelApp/Enable', {})
		setTimeout(() => this.fetchControlPanelConfig(), 500)
	}

	public disableControlPanel(): void {
		this.sendMessage('/ControlPanelApp/Disable', {})
		setTimeout(() => this.fetchControlPanelConfig(), 500)
	}

	public toggleControlPanel(): void {
		if (this.controlPanelEnabled) {
			this.disableControlPanel()
		} else {
			this.enableControlPanel()
		}
	}

	// NMOS methods
	public fetchNmosStatus(): void {
		this.sendMessage('/Nmos/FetchStatus', {})
	}

	public enableNmos(): void {
		this.sendMessage('/Nmos/Enable', {})
		setTimeout(() => this.fetchNmosStatus(), 500)
	}

	public disableNmos(): void {
		this.sendMessage('/Nmos/Disable', {})
		setTimeout(() => this.fetchNmosStatus(), 500)
	}

	public toggleNmos(): void {
		if (this.nmosEnabled) {
			this.disableNmos()
		} else {
			this.enableNmos()
		}
	}

	// Identify methods
	// /Identify only exposes a bare on/off latch: Enable starts the panel's identify
	// blinking and it keeps blinking until a Disable arrives. Measured on hardware:
	// the blink itself is generated by the panel on its own free-running ~600ms clock
	// (~300ms lit / ~300ms dark, all key LED rings together, white overlay vs black),
	// so an Enable can land anywhere in that cycle - the first blink after Enable may
	// be a truncated "runt" (observed as short as 51ms). Synthesizing flashes with
	// timed Enable/Disable windows therefore produces a random-looking result.
	//
	// flashIdentify() instead enables ONCE and counts the panel's own blink edges,
	// which the panel broadcasts to every /live-view client as
	// LeverKeyLedRingStateChanged (no subscription needed): a full blink = a lit
	// phase >= IDENTIFY_MIN_FULL_BLINK_MS (runts are ignored), and Disable is sent in
	// the dark phase right after the Nth full blink. If no edges arrive (unexpected
	// firmware) it falls back to a duration based on the measured cycle. Every
	// identify action bumps the target's flash generation, cancelling any in-flight
	// flash - so "Disable Identify" doubles as a stop button.
	private static readonly IDENTIFY_MIN_FULL_BLINK_MS = 150
	private static readonly IDENTIFY_BLINK_CYCLE_MS = 600
	private static readonly IDENTIFY_NO_EDGE_FALLBACK_MS = 2000
	private bumpIdentifyFlashGen(key: string): number {
		const gen = (this.identifyFlashGens.get(key) ?? 0) + 1
		this.identifyFlashGens.set(key, gen)
		return gen
	}

	private isIdentifyFlashCurrent(key: string, gen: number): boolean {
		return this.identifyFlashGens.get(key) === gen
	}

	private cancelAllIdentifyFlashes(): void {
		for (const key of this.identifyFlashGens.keys()) {
			this.bumpIdentifyFlashGen(key)
		}
	}

	public fetchIdentifyStatus(): void {
		this.sendMessage('/Identify/FetchStatus', {})
	}

	public enableIdentify(): void {
		this.bumpIdentifyFlashGen('local')
		this.sendMessage('/Identify/Enable', {})
		this.identifyEnabled = true
		this.setVariableValues({ identify_status: 'Active' })
		this.checkFeedbacks('identifyEnabled')
	}

	public disableIdentify(): void {
		this.bumpIdentifyFlashGen('local')
		this.sendMessage('/Identify/Disable', {})
		this.identifyEnabled = false
		this.setVariableValues({ identify_status: 'Inactive' })
		this.checkFeedbacks('identifyEnabled')
	}

	public toggleIdentify(): void {
		if (this.identifyEnabled) {
			this.disableIdentify()
		} else {
			this.enableIdentify()
		}
	}

	// Watch the panel's identify blink on a short-lived /live-view socket and
	// resolve after the Nth FULL blink completes (we are then in the dark phase).
	// onReady fires once the watch socket is OPEN - the caller must send the
	// Enable there, not before: enabling first races the socket handshake and the
	// watcher misses the first blink's lit edge, over-counting by one (seen on
	// hardware). If the socket never opens, onReady fires on the fallback path.
	// Resolves 'counted' on success, 'fallback' when edges are unavailable (caller
	// should hold identify for a duration instead), 'cancelled' when a newer
	// identify action superseded this flash.
	private async watchIdentifyBlinks(
		host: string,
		port: number,
		count: number,
		isCurrent: () => boolean,
		onReady: () => void,
	): Promise<'counted' | 'fallback' | 'cancelled'> {
		return new Promise((resolve) => {
			let watch: WebSocket
			try {
				watch = new WebSocket(`ws://${host}:${port}/live-view`)
			} catch {
				resolve('fallback')
				return
			}
			let fullBlinks = 0
			let litSince = 0
			let sawEdge = false
			let settled = false
			let noEdgeFallback: ReturnType<typeof setTimeout> | undefined
			const settle = (result: 'counted' | 'fallback' | 'cancelled') => {
				if (settled) return
				settled = true
				clearTimeout(hardCap)
				if (noEdgeFallback) clearTimeout(noEdgeFallback)
				clearInterval(cancelPoll)
				try {
					watch.close()
				} catch {
					// already closed
				}
				resolve(result)
			}
			const hardCap = setTimeout(
				() => settle('fallback'),
				count * 1.5 * RiedelRSP1232HLInstance.IDENTIFY_BLINK_CYCLE_MS + 6000,
			)
			const cancelPoll = setInterval(() => {
				if (!isCurrent()) settle('cancelled')
			}, 100)
			watch.on('open', () => {
				onReady()
				noEdgeFallback = setTimeout(() => {
					if (!sawEdge) settle('fallback')
				}, RiedelRSP1232HLInstance.IDENTIFY_NO_EDGE_FALLBACK_MS)
			})
			watch.on('error', () => settle('fallback'))
			watch.on('close', () => settle('fallback'))
			watch.on('message', (raw: WebSocket.Data, isBinary: boolean) => {
				if (isBinary) return
				const buf = Buffer.isBuffer(raw)
					? raw
					: Array.isArray(raw)
						? Buffer.concat(raw)
						: typeof raw === 'string'
							? Buffer.from(raw, 'utf8')
							: Buffer.from(raw)
				let data: { topic?: string; body?: Record<string, unknown> }
				try {
					data = JSON.parse(buf.toString('utf8'))
				} catch {
					return
				}
				if (!data.topic?.endsWith('LeverKeyLedRingStateChanged')) return
				const body = data.body ?? {}
				// All keys blink together - key 0 on the master panel is our clock.
				if (body.keyId !== 0 || body.panelId !== 0) return
				sawEdge = true
				const color = (body.upperColor ?? {}) as { red?: number; green?: number; blue?: number }
				const lit = (color.red ?? 0) + (color.green ?? 0) + (color.blue ?? 0) > 0
				const now = Date.now()
				if (lit) {
					litSince = now
				} else if (litSince > 0) {
					if (now - litSince >= RiedelRSP1232HLInstance.IDENTIFY_MIN_FULL_BLINK_MS) {
						fullBlinks++
						if (fullBlinks >= count) settle('counted')
					}
					litSince = 0
				}
			})
		})
	}

	public async flashIdentify(count: number): Promise<void> {
		if (count < 1) return
		const gen = this.bumpIdentifyFlashGen('local')
		const isCurrent = () => this.isIdentifyFlashCurrent('local', gen)
		let enabledAt = 0
		const enable = () => {
			if (enabledAt) return
			enabledAt = Date.now()
			this.sendMessage('/Identify/Enable', {})
			this.identifyEnabled = true
			this.setVariableValues({ identify_status: 'Active' })
			this.checkFeedbacks('identifyEnabled')
		}
		const target = this.parseIpAndPort()
		const result = target?.ip
			? await this.watchIdentifyBlinks(target.ip, target.port ?? 80, count, isCurrent, enable)
			: 'fallback'
		if (result === 'fallback') {
			// Watcher unavailable (or it never opened): enable now and hold for a duration.
			enable()
			const remaining = (count - 0.5) * RiedelRSP1232HLInstance.IDENTIFY_BLINK_CYCLE_MS - (Date.now() - enabledAt)
			if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
		}
		// 'cancelled' means a newer identify action owns the latch now - leave it be.
		if (isCurrent()) {
			this.sendMessage('/Identify/Disable', {})
			this.identifyEnabled = false
			this.setVariableValues({ identify_status: 'Inactive' })
			this.checkFeedbacks('identifyEnabled')
		}
	}

	// Identify-by-IP methods
	// Open a short-lived WebSocket directly to an arbitrary panel, send identify command(s),
	// then close. This lets one Companion connection flash any panel on the network by IP
	// (e.g. from a custom variable) without needing a dedicated persistent connection - and
	// therefore without live feedbacks/variables/status polling - for every physical panel.
	private async runIdentifyOnRemote(
		host: string,
		run: (send: (topic: string) => void) => Promise<void>,
	): Promise<void> {
		if (!host) {
			this.log('warn', 'Identify by IP: no host provided')
			return
		}
		const url = `ws://${host}:${this.config.port}/websocket`
		const socket = new WebSocket(url)
		try {
			await new Promise<void>((resolve, reject) => {
				const timeout = setTimeout(() => reject(new Error('connection timeout')), 5000)
				socket.once('open', () => {
					clearTimeout(timeout)
					resolve()
				})
				socket.once('error', (error) => {
					clearTimeout(timeout)
					reject(error)
				})
			})
			const send = (topic: string) => socket.send(JSON.stringify({ topic, body: {} }))
			await run(send)
			// give the last frame a moment to flush before closing the socket
			await new Promise((resolve) => setTimeout(resolve, 100))
		} catch (error) {
			this.log('error', `Identify command to ${host} failed: ${error}`)
		} finally {
			socket.close()
		}
	}

	public async enableIdentifyAtIp(host: string): Promise<void> {
		this.bumpIdentifyFlashGen(host)
		await this.runIdentifyOnRemote(host, async (send) => {
			send('/Identify/Enable')
		})
	}

	public async disableIdentifyAtIp(host: string): Promise<void> {
		this.bumpIdentifyFlashGen(host)
		await this.runIdentifyOnRemote(host, async (send) => {
			send('/Identify/Disable')
		})
	}

	public async flashIdentifyAtIp(host: string, count: number): Promise<void> {
		if (count < 1) return
		const gen = this.bumpIdentifyFlashGen(host)
		const isCurrent = () => this.isIdentifyFlashCurrent(host, gen)
		await this.runIdentifyOnRemote(host, async (send) => {
			let enabledAt = 0
			const enable = () => {
				if (enabledAt) return
				enabledAt = Date.now()
				send('/Identify/Enable')
			}
			const result = await this.watchIdentifyBlinks(host, this.config.port ?? 80, count, isCurrent, enable)
			if (result === 'fallback') {
				enable()
				const remaining = (count - 0.5) * RiedelRSP1232HLInstance.IDENTIFY_BLINK_CYCLE_MS - (Date.now() - enabledAt)
				if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
			}
			if (isCurrent()) send('/Identify/Disable')
		})
	}

	// Key Mute (Rotary Push) Methods via LiveView WebSocket API
	private async runLiveViewCommand(host: string, run: (socket: WebSocket) => Promise<void>): Promise<void> {
		if (!host) {
			this.log('warn', 'LiveView command: no host provided')
			return
		}
		const url = `ws://${host}:${this.config.port}/live-view`
		const socket = new WebSocket(url)
		try {
			await new Promise<void>((resolve, reject) => {
				const timeout = setTimeout(() => reject(new Error('LiveView connection timeout')), 5000)
				socket.once('open', () => {
					clearTimeout(timeout)
					resolve()
				})
				socket.once('error', (error) => {
					clearTimeout(timeout)
					reject(error)
				})
			})
			await run(socket)
			// Wait briefly before closing to ensure the final release message flushes
			await new Promise((resolve) => setTimeout(resolve, 100))
		} catch (error) {
			this.log('error', `LiveView command to ${host} failed: ${error}`)
		} finally {
			socket.close()
		}
	}

	public async toggleKeyMute(panelId: number, keyNumber: number, durationMs = 250): Promise<void> {
		await this.toggleKeyMutes(panelId, [keyNumber], durationMs)
	}

	public async toggleKeyMutes(panelId: number, keyNumbers: number[], durationMs = 250): Promise<void> {
		const target = this.parseIpAndPort()
		if (!target || !target.ip) {
			this.log('warn', 'Toggle Key Mute: no host configured')
			return
		}
		await this.toggleKeyMutesAtIp(target.ip, panelId, keyNumbers, durationMs)
	}

	public async toggleKeyMuteAtIp(host: string, panelId: number, keyNumber: number, durationMs = 250): Promise<void> {
		await this.toggleKeyMutesAtIp(host, panelId, [keyNumber], durationMs)
	}

	/**
	 * Toggle a set of keys in ONE live-view session: all keys are pressed together,
	 * held once, then released together. Toggling them one at a time instead would
	 * open a socket and serve a full hold per key, which makes a batch of eight take
	 * several seconds and visibly cascade down the panel.
	 */
	public async toggleKeyMutesAtIp(
		host: string,
		panelId: number,
		keyNumbers: number[],
		durationMs = 250,
	): Promise<void> {
		const keyIds: number[] = []
		for (const keyNumber of keyNumbers) {
			if (keyNumber < 1) {
				this.log('warn', `Invalid key number: ${keyNumber}. Must be >= 1`)
				continue
			}
			keyIds.push(keyNumber - 1)
		}
		if (keyIds.length === 0) return

		await this.runLiveViewCommand(host, async (socket) => {
			// One JSON message per frame - the panel rejects arrays and newline-separated batches.
			const sendAll = (buttonState: 'Pressed' | 'Released') => {
				for (const keyId of keyIds) {
					socket.send(JSON.stringify({ topic: '/LiveView/SimulateButton', body: { panelId, keyId, buttonState } }))
				}
			}

			sendAll('Pressed')

			// Hold duration (minimum 200ms required by panel firmware), served once for the whole batch
			await new Promise((resolve) => setTimeout(resolve, Math.max(durationMs, 200)))

			sendAll('Released')
		})
	}

	/**
	 * Nudge the volume of one or more keys by a relative number of detents.
	 *
	 * The panel has no absolute "set volume" command - leverKeysRotary.stepsTurned is a
	 * last-turn delta, not a position - so volume is only ever moved relatively. Sending
	 * the same step to a set of keys therefore trims them as a group while preserving
	 * whatever balance they already had.
	 *
	 * All the keys go out over a single live-view session, reusing the persistent
	 * monitoring socket when one is open so a spin does not pay a connect per detent.
	 */
	public async adjustKeyVolumes(panelId: number, keyNumbers: number[], steps: number): Promise<void> {
		if (steps === 0 || keyNumbers.length === 0) return
		const keyIds = keyNumbers.filter((keyNumber) => keyNumber >= 1).map((keyNumber) => keyNumber - 1)
		if (keyIds.length === 0) return

		const frames = keyIds.map((keyId) =>
			JSON.stringify({
				topic: '/LiveView/SimulateLeverKeyRotary',
				body: { panelId, keyId, stepsTurned: steps },
			}),
		)

		const live = this.liveViewWs
		if (live && live.readyState === WebSocket.OPEN) {
			for (const frame of frames) live.send(frame)
			return
		}

		const target = this.parseIpAndPort()
		if (!target || !target.ip) {
			this.log('warn', 'Adjust Key Volume: no host configured')
			return
		}
		await this.runLiveViewCommand(target.ip, async (socket) => {
			for (const frame of frames) socket.send(frame)
		})
	}

	/**
	 * Fill in this panel's Artist node/port automatically, once.
	 *
	 * Only runs when an RRCS host is configured and the address has not been set,
	 * because the lookup pulls the entire Artist port list (~5 MB). The result is
	 * saved back to the connection config, so it happens once and never again -
	 * a fleet of panels restarting must not each re-download that.
	 */
	private async autoDiscoverArtistAddress(): Promise<void> {
		if (this.artistDiscoveryDone) return
		const host = String(this.config.rrcsHost ?? '').trim()
		if (!host) return
		if (Number(this.config.artistNode ?? 0) || Number(this.config.artistPort ?? 0)) return
		this.artistDiscoveryDone = true // one attempt per session, success or not
		const result = await this.discoverArtistAddress()
		this.log(result.ok ? 'info' : 'warn', result.message)
	}

	/**
	 * Look this panel up in Artist by name and store the address it finds.
	 * Exposed so it can also be re-run on demand from an action.
	 */
	public async discoverArtistAddress(): Promise<{ ok: boolean; message: string }> {
		const host = String(this.config.rrcsHost ?? '').trim()
		if (!host) return { ok: false, message: 'Discover Artist Address: no RRCS host configured' }
		const name = this.panelCustomName
		if (!name) {
			return {
				ok: false,
				message:
					'Discover Artist Address: the panel has not reported its name yet - enable "Monitor key presses" and try again',
			}
		}
		try {
			const found = await findPortByName({ host, port: Number(this.config.rrcsPort ?? 8193) }, name)
			if (!found) {
				return {
					ok: false,
					message: `Discover Artist Address: no Artist port is named "${name}". Set Artist Node/Port by hand, or rename to match.`,
				}
			}
			this.config = { ...this.config, artistNode: found.node, artistPort: found.port }
			this.saveConfig(this.config)
			this.artistDiscoveryDone = true
			return {
				ok: true,
				message: `Discover Artist Address: "${found.matchedName}" is Node ${found.node} Port ${found.port} - saved to this connection`,
			}
		} catch (error) {
			return { ok: false, message: `Discover Artist Address failed: ${error}` }
		}
	}

	// Getter methods for feedbacks
	public getKeyVolume(panelId: number, keyNumber: number): number | undefined {
		const level = this.volumeLevels.get(`${panelId}:${keyNumber - 1}`)
		return level === undefined ? undefined : Math.round(level * 100)
	}

	/**
	 * Last known live address per race control position, with the moment it was
	 * confirmed. A resolve inside the TTL reuses it, so a burst of buttons does
	 * not re-probe the network five times over.
	 */
	private raceControlResolved: Map<number, { session: number; ip: string; at: number }> = new Map()
	/** In-flight resolves, so concurrent buttons for one seat share a single probe. */
	private raceControlInFlight: Map<number, Promise<{ session: number; ip: string } | null>> = new Map()
	/**
	 * Address this connection resolved for the position it follows. Null until the
	 * first resolve, and cleared before each reconnect so a session change is
	 * picked up rather than reconnecting to an address the panel has left.
	 */
	private followedHost: string | null = null

	/**
	 * A configured number, or the default when it is absent or not usable.
	 *
	 * Companion only applies a field's default when a connection is CREATED, so a
	 * connection that predates these fields stores nothing for them and they come
	 * back as 0 or ''. `?? default` does not catch that - 0 is not nullish - so a
	 * pre-existing connection would silently get base 0 / stride 0 and address
	 * every seat as .1-.5. Treat anything not positive as "unset".
	 */
	private static configNumber(value: unknown, fallback: number): number {
		const n = Number(value)
		return Number.isFinite(n) && n > 0 ? n : fallback
	}

	private raceControlScheme(): RaceControlScheme {
		return {
			subnet: String(this.config.raceControlSubnet ?? '').trim() || DEFAULT_SCHEME.subnet,
			base: RiedelRSP1232HLInstance.configNumber(this.config.raceControlBase, DEFAULT_SCHEME.base),
			stride: RiedelRSP1232HLInstance.configNumber(this.config.raceControlStride, DEFAULT_SCHEME.stride),
		}
	}

	private raceControlProbeTimeout(): number {
		return Math.max(200, RiedelRSP1232HLInstance.configNumber(this.config.raceControlProbeMs, 1500))
	}

	/**
	 * Is there a panel at this address?
	 *
	 * Deliberately a WebSocket handshake against /websocket rather than a bare TCP
	 * connect. A TCP connect only proves something answers on the port, and these
	 * subnets carry plenty that is not a panel - a web server in the same range
	 * accepts the connection and would be mistaken for the live session, after
	 * which we would aim identify and mute commands at it. Nothing but a panel
	 * completes the upgrade. It costs about 70ms more, on cold resolves only.
	 *
	 * An address with nothing behind it does NOT fail fast: there is no RST to
	 * collect, so it hangs until the timeout. That is why callers must race these
	 * rather than await them one at a time.
	 */
	private async probeHost(ip: string, timeoutMs: number): Promise<boolean> {
		return new Promise((resolve) => {
			const socket = new WebSocket(`ws://${ip}:${this.config.port ?? 80}/websocket`)
			let settled = false
			const finish = (alive: boolean) => {
				if (settled) return
				settled = true
				try {
					socket.close()
				} catch {
					// already closing; nothing to do
				}
				resolve(alive)
			}
			const timer = setTimeout(() => finish(false), timeoutMs)
			socket.once('open', () => {
				clearTimeout(timer)
				finish(true)
			})
			socket.once('error', () => {
				clearTimeout(timer)
				finish(false)
			})
		})
	}

	/**
	 * Find the live address for a race control position.
	 *
	 * With an explicit session this is pure arithmetic - no network at all. With
	 * SESSION_AUTO it races every session address for that seat and takes the
	 * first to answer, which lands in ~150-400ms. Probing them in turn instead
	 * would cost one full timeout per dead session before reaching the live one.
	 *
	 * The previously resolved session is tried first and, if it answers, wins
	 * outright - a session rarely changes between two button presses.
	 */
	public async resolveRaceControlPanel(
		position: number,
		session: number,
	): Promise<{ session: number; ip: string } | null> {
		const scheme = this.raceControlScheme()
		if (session !== SESSION_AUTO) {
			return { session, ip: raceControlIp(scheme, position, session) }
		}
		const cached = this.raceControlResolved.get(position)
		const ttl = Math.max(0, RiedelRSP1232HLInstance.configNumber(this.config.raceControlCacheMs, 20000))
		if (cached && Date.now() - cached.at < ttl) {
			return { session: cached.session, ip: cached.ip }
		}
		const existing = this.raceControlInFlight.get(position)
		if (existing) return existing

		const attempt = (async (): Promise<{ session: number; ip: string } | null> => {
			const timeout = this.raceControlProbeTimeout()
			const candidates = sessionCandidates(scheme, position)
			// Put the last known session first so the common case settles on the
			// very first answer rather than waiting on the whole race.
			if (cached) {
				const index = candidates.findIndex((c) => c.session === cached.session)
				if (index > 0) candidates.unshift(...candidates.splice(index, 1))
			}
			const winner = await new Promise<{ session: number; ip: string } | null>((resolve) => {
				let outstanding = candidates.length
				let done = false
				for (const candidate of candidates) {
					void this.probeHost(candidate.ip, timeout).then((alive) => {
						if (done) return
						if (alive) {
							done = true
							resolve(candidate)
							return
						}
						outstanding -= 1
						if (outstanding === 0) resolve(null)
					})
				}
			})
			if (winner) {
				this.raceControlResolved.set(position, { ...winner, at: Date.now() })
				this.publishRaceControlVariables(position, winner)
				this.log('info', `Race control panel ${position}: ${sessionLabel(winner.session)} online at ${winner.ip}`)
			} else {
				this.raceControlResolved.delete(position)
				this.publishRaceControlVariables(position, null)
				this.log('warn', `Race control panel ${position}: no session responded`)
			}
			return winner
		})()

		this.raceControlInFlight.set(position, attempt)
		try {
			return await attempt
		} finally {
			this.raceControlInFlight.delete(position)
		}
	}

	/** Resolve every position at once, for a single refresh button or a poll. */
	public async resolveAllRaceControlPanels(): Promise<void> {
		await Promise.all(RACE_CONTROL_POSITIONS.map(async (p) => this.resolveRaceControlPanel(p.id, SESSION_AUTO)))
		this.checkFeedbacks('raceControlSession')
	}

	/**
	 * Move a race control position onto a different session.
	 *
	 * A session IS an address here - the panel has no session concept of its own -
	 * so switching session means rewriting the panel's static IP. The panel could
	 * be on any of its session addresses, so the live one is found first rather
	 * than firing the change at all five candidates.
	 *
	 * Only the address is touched. Prefix, gateway, mask and DHCP flag are left
	 * exactly as fetched: every session address for a position is inside the same
	 * /24, so nothing else needs to move, and not touching them cannot break them.
	 *
	 * The connection dies as the change takes effect - we are talking to the panel
	 * over the very address being rewritten - so a drop after the update is sent is
	 * success, not failure.
	 */
	/**
	 * Move a position to a session.
	 *
	 * Reports whether the panel actually MOVED, not merely whether the call
	 * succeeded - a position already on the requested session is a success that
	 * changed nothing. Callers need that distinction: the post-move reboot exists
	 * to work around a firmware bug triggered BY the address change, so a panel
	 * that never changed address must not be rebooted.
	 */
	public async setRaceControlSession(
		position: number,
		targetSession: number,
	): Promise<{ ok: boolean; moved: boolean; ip: string }> {
		const scheme = this.raceControlScheme()
		const targetIp = raceControlIp(scheme, position, targetSession)
		const current = await this.resolveRaceControlPanel(position, SESSION_AUTO)
		if (!current) {
			this.log('error', `Set Session: no panel responded for position ${position}; nothing to move`)
			return { ok: false, moved: false, ip: targetIp }
		}
		if (current.ip === targetIp) {
			this.log('info', `Set Session: position ${position} is already on ${sessionLabel(targetSession)}`)
			return { ok: true, moved: false, ip: targetIp }
		}
		this.log(
			'info',
			`Set Session: moving position ${position} from ${sessionLabel(current.session)} (${current.ip}) ` +
				`to ${sessionLabel(targetSession)} (${targetIp})`,
		)
		const ok = await this.rewriteInterfaceAddress(current.ip, targetIp)
		// Either way the cached address is now wrong: on success the panel has
		// moved, on failure we no longer trust what we think we know.
		this.raceControlResolved.delete(position)
		if (ok) {
			this.publishRaceControlVariables(position, { session: targetSession, ip: targetIp })
		} else {
			this.publishRaceControlVariables(position, null)
		}
		return { ok, moved: ok, ip: targetIp }
	}

	/**
	 * Wait for a panel to answer at an address, up to a bound.
	 *
	 * Uses the same WebSocket handshake as session resolution, so it only reports
	 * success for something that is actually a panel.
	 */
	public async waitForPanel(ip: string, timeoutMs = 45000): Promise<boolean> {
		const deadline = Date.now() + timeoutMs
		while (Date.now() < deadline) {
			if (await this.probeHost(ip, this.raceControlProbeTimeout())) return true
			await new Promise((resolve) => setTimeout(resolve, 1000))
		}
		return false
	}

	/**
	 * Reboot a panel at an arbitrary address.
	 *
	 * The panel drops the socket as it goes down, which is the expected outcome
	 * rather than a failure.
	 */
	public async rebootDeviceAtIp(host: string): Promise<void> {
		if (!host) {
			this.log('warn', 'Reboot by IP: no host provided')
			return
		}
		const socket = new WebSocket(`ws://${host}:${this.config.port ?? 80}/websocket`)
		try {
			await new Promise<void>((resolve, reject) => {
				const timeout = setTimeout(() => reject(new Error('connection timeout')), 5000)
				socket.once('open', () => {
					clearTimeout(timeout)
					resolve()
				})
				socket.once('error', (error) => {
					clearTimeout(timeout)
					reject(error)
				})
			})
			socket.send(JSON.stringify({ topic: '/Reboot/RebootDevice', body: {} }))
			this.log('info', `Reboot sent to ${host}`)
			await new Promise((resolve) => setTimeout(resolve, 250))
		} catch (error) {
			this.log('error', `Reboot to ${host} failed: ${error}`)
		} finally {
			socket.close()
		}
	}

	/**
	 * Wait for each moved panel to come back, then reboot it.
	 *
	 * Deliberately a second pass rather than reboot-as-you-go: every panel is moved
	 * first, then all of them are rebooted, so the fleet goes down and comes back in
	 * one window instead of a rolling outage lasting one boot cycle per seat.
	 */
	public async rebootMovedPanels(moved: Array<{ position: number; ip: string }>): Promise<void> {
		for (const { position, ip } of moved) {
			const back = await this.waitForPanel(ip)
			if (!back) {
				this.log('error', `Reboot: position ${position} never returned at ${ip}; skipping its reboot`)
				continue
			}
			await this.rebootDeviceAtIp(ip)
		}
	}

	/**
	 * Rewrite the IPv4 address of whichever interface on `host` currently answers
	 * on `host`, leaving every other setting untouched.
	 *
	 * The interface is found by matching the address rather than assuming Media1,
	 * so this keeps working on a panel wired through a different port.
	 */
	private async rewriteInterfaceAddress(host: string, newIp: string): Promise<boolean> {
		const url = `ws://${host}:${this.config.port ?? 80}/websocket`
		const socket = new WebSocket(url)
		let updateSent = false
		try {
			await new Promise<void>((resolve, reject) => {
				const timeout = setTimeout(() => reject(new Error('connection timeout')), 5000)
				socket.once('open', () => {
					clearTimeout(timeout)
					resolve()
				})
				socket.once('error', (error) => {
					clearTimeout(timeout)
					reject(error)
				})
			})
			const settings = await new Promise<NetworkSettings | null>((resolve) => {
				const timeout = setTimeout(() => resolve(null), 5000)
				socket.on('message', (data: WebSocket.Data) => {
					try {
						const message = JSON.parse(decodeWebSocketData(data)) as WebSocketMessage
						if (message.topic !== '/NetworkSettings/FetchNetworkSettingsResponse') return
						clearTimeout(timeout)
						resolve((message.body as { networkSettings?: NetworkSettings }).networkSettings ?? null)
					} catch {
						// not JSON, or not ours - keep waiting for the real reply
					}
				})
				socket.send(JSON.stringify({ topic: '/NetworkSettings/FetchNetworkSettings', body: {} }))
			})
			if (!settings) {
				this.log('error', `Set Session: ${host} did not return its network settings`)
				return false
			}
			const target = settings.networkInterfaceSettings.find((iface) => iface.ipv4Settings?.ipAddress === host)
			if (!target) {
				this.log(
					'error',
					`Set Session: no interface on ${host} reports that address, so there is nothing safe to rewrite`,
				)
				return false
			}
			if (target.dhcpActive) {
				this.log('error', `Set Session: ${target.interfaceId} on ${host} is on DHCP; refusing to set a static address`)
				return false
			}
			target.ipv4Settings.ipAddress = newIp
			this.log('info', `Set Session: rewriting ${target.interfaceId} on ${host} to ${newIp}`)
			socket.send(
				JSON.stringify({ topic: '/NetworkSettings/UpdateNetworkSettings', body: { networkSettings: settings } }),
			)
			updateSent = true
			// Give the panel a moment to apply it. It drops the connection as the
			// address changes, which is the expected outcome.
			await new Promise((resolve) => setTimeout(resolve, 500))
			return true
		} catch (error) {
			if (updateSent) {
				// The socket died after the update went out - that is the address
				// change landing, not a failure.
				this.log('info', `Set Session: ${host} dropped the connection after the update, as expected`)
				return true
			}
			this.log('error', `Set Session: ${host} failed: ${error}`)
			return false
		} finally {
			socket.close()
		}
	}

	/** Last resolved address for a position, without touching the network. */
	public getRaceControlResolved(position: number): { session: number; ip: string } | undefined {
		const cached = this.raceControlResolved.get(position)
		return cached ? { session: cached.session, ip: cached.ip } : undefined
	}

	private publishRaceControlVariables(position: number, resolved: { session: number; ip: string } | null): void {
		const prefix = positionVariablePrefix(position)
		this.setVariableValues({
			[`${prefix}ip`]: resolved?.ip ?? '',
			[`${prefix}session`]: resolved ? sessionLabel(resolved.session) : 'Offline',
		})
		this.checkFeedbacks('raceControlSession')
	}

	/** Interfaces this panel reported having, in display order. */
	public getKnownInterfaces(): string[] {
		return [...this.knownInterfaces]
	}

	/** Interfaces that can be given an IP address (everything but expansion links). */
	public getConfigurableInterfaces(): string[] {
		return this.knownInterfaces.filter((id) => hasIpVariable(id))
	}

	/** Media interfaces, which are the ones with a physical port assignment. */
	public getMediaInterfaces(): string[] {
		return this.knownInterfaces.filter((id) => isMediaInterface(id))
	}

	/** Physical ETH port currently assigned to a media interface, if known. */
	public getMediaExternalPort(interfaceId: string): string | undefined {
		return this.mediaPortAssignments.get(interfaceId)?.externalPort
	}

	/**
	 * Record interfaces the panel has told us about. Anything new gets its
	 * variables defined and defaulted, and the dropdowns that offer interfaces
	 * are rebuilt so they only ever list ports this panel really has.
	 */
	private noteInterfacesSeen(interfaceIds: string[]): void {
		const merged = sortInterfaces([...this.knownInterfaces, ...interfaceIds])
		if (merged.join(',') === this.knownInterfaces.join(',')) return
		const added = merged.filter((id) => !this.knownInterfaces.includes(id))
		this.knownInterfaces = merged
		this.setVariableDefinitions(getVariableDefinitions(this.knownPanels, this.knownInterfaces))
		// Only the new ones, so a rescan never wipes a reading we already have.
		if (added.length > 0) this.setVariableValues(getInterfaceDefaultValues(added))
		this.setActionDefinitions(getActions(this))
		this.setFeedbackDefinitions(getFeedbacks(this))
		this.setPresetDefinitions(getPresets(this.knownInterfaces))
		this.log('info', `Interfaces detected: ${this.knownInterfaces.join(', ')}`)
		if (added.length > 0) {
			// Newly discovered interfaces have no readings yet.
			for (const id of added) {
				this.fetchNetworkStatus(id)
				this.fetchNetworkLinkStatus(id)
			}
		}
	}

	/** Panels currently known to be attached (always includes the master, 0). */
	public getKnownPanels(): number[] {
		return [...this.knownPanels]
	}

	/**
	 * Record a panel we have seen traffic from. Display frames name their panel, so
	 * an expansion panel becomes known even if FetchPanelInfo was missed.
	 */
	private notePanelSeen(panelId: number): void {
		if (this.knownPanels.includes(panelId)) return
		this.knownPanels = [...this.knownPanels, panelId].sort((a, b) => a - b)
		// Panels are discovered one display frame at a time, so a panel with two
		// expansions arrives as three separate discoveries seconds apart. Rebuilding
		// the whole variable set on each one makes Companion re-resolve every
		// reference three times over, on every reconnect. Coalesce the burst.
		this.schedulePanelVariableRefresh()
	}

	private schedulePanelVariableRefresh(): void {
		if (this.panelRefreshTimer) clearTimeout(this.panelRefreshTimer)
		this.panelRefreshTimer = setTimeout(() => {
			this.panelRefreshTimer = null
			this.refreshPanelVariables()
		}, PANEL_DISCOVERY_DEBOUNCE_MS)
	}

	/** Redefine variables so newly discovered expansion panels get their own set. */
	private refreshPanelVariables(): void {
		this.setVariableDefinitions(getVariableDefinitions(this.knownPanels, this.knownInterfaces))
		this.setVariableValues({ panels: this.knownPanels.join(','), panel_count: String(this.knownPanels.length) })
		this.log('info', `Panels detected: ${this.knownPanels.join(', ')}`)
	}

	public isConnected(): boolean {
		return this.ws !== null && this.ws.readyState === WebSocket.OPEN
	}

	public getInterfaceIp(interfaceId: string): string | undefined {
		return this.interfaceIps.get(interfaceId)
	}

	public getInterfaceLinkStatus(interfaceId: string): string | undefined {
		return this.interfaceLinkStatuses.get(interfaceId)
	}

	public getIdentifyEnabled(): boolean {
		return this.identifyEnabled
	}

	public getArtistConnectionStatus(): string {
		return this.artistConnectionStatus
	}

	public getHealthStatus(): string {
		return this.healthStatus
	}

	public getAlarmCount(): number {
		return this.alarmList.length
	}

	public getPtpStatus(): string {
		return this.ptpStatus
	}

	public getControlPanelEnabled(): boolean {
		return this.controlPanelEnabled
	}

	public getNmosEnabled(): boolean {
		return this.nmosEnabled
	}

	// Key-event getters (keyNumber is 1-based to match the mute actions)
	public getLeverState(panelId: number, keyNumber: number): string | undefined {
		return this.leverStates.get(`${panelId}:${keyNumber - 1}`)
	}

	public getButtonState(panelId: number, keyNumber: number): string | undefined {
		return this.buttonStates.get(`${panelId}:${keyNumber - 1}`)
	}

	/**
	 * True/false if the key's mute state is known, undefined if it isn't yet
	 * (mute monitoring disabled, key on another shift page, or no snapshot yet).
	 * keyNumber is 1-based; panelId 0 is the master, 1-4 expansion panels.
	 */
	public getKeyMuted(panelId: number, keyNumber: number): boolean | undefined {
		return this.mutedKeys.get(`${panelId}:${keyNumber - 1}`)
	}

	/**
	 * Snapshot the current mute state so it can be restored later.
	 * Pass a list of 1-based key numbers, or null for every key whose state is known.
	 * Keys with unknown state cannot be captured and are reported back to the caller.
	 */
	public captureMuteSnapshot(
		slot: string,
		panelId: number,
		keys: number[] | null,
	): { captured: number[]; unknown: number[] } {
		const candidates = keys && keys.length > 0 ? keys : Array.from({ length: 32 }, (_, i) => i + 1)
		// Capturing a different panel into the same slot replaces that panel's entries
		// but leaves other panels' entries intact, so one slot can span panels.
		const snapshot = new Map(this.muteSnapshots.get(slot) ?? [])
		for (const key of [...snapshot.keys()]) {
			if (key.startsWith(`${panelId}:`)) snapshot.delete(key)
		}
		const captured: number[] = []
		const unknown: number[] = []
		for (const keyNumber of candidates) {
			const muted = this.mutedKeys.get(`${panelId}:${keyNumber - 1}`)
			if (muted === undefined) {
				unknown.push(keyNumber)
				continue
			}
			snapshot.set(`${panelId}:${keyNumber}`, muted)
			captured.push(keyNumber)
		}
		if (snapshot.size > 0) {
			this.muteSnapshots.set(slot, snapshot)
			this.lastSnapshotSlot = slot
			this.publishSnapshotState()
			this.checkFeedbacks('muteSnapshotDiffers')
		}
		return { captured, unknown }
	}

	/** The stored snapshot for a slot: `${panelId}:${keyNumber}` (1-based key) -> was muted. */
	public getMuteSnapshot(slot: string): Map<string, boolean> | undefined {
		return this.muteSnapshots.get(slot)
	}

	public clearMuteSnapshot(slot: string): boolean {
		const existed = this.muteSnapshots.delete(slot)
		if (existed) {
			if (this.lastSnapshotSlot === slot) this.lastSnapshotSlot = ''
			this.publishSnapshotState()
			this.checkFeedbacks('muteSnapshotDiffers')
		}
		return existed
	}

	/**
	 * True when a snapshot exists and at least one of its keys is currently in a
	 * different state - i.e. restoring it would actually change something. Lets a
	 * restore button light up only when there is something to undo.
	 */
	public muteSnapshotDiffers(slot: string): boolean {
		const snapshot = this.muteSnapshots.get(slot)
		if (!snapshot) return false
		for (const [key, wasMuted] of snapshot) {
			const [panelPart, keyPart] = key.split(':')
			const current = this.mutedKeys.get(`${panelPart}:${Number(keyPart) - 1}`)
			if (current !== undefined && current !== wasMuted) return true
		}
		return false
	}

	private publishSnapshotState(): void {
		const last = this.muteSnapshots.get(this.lastSnapshotSlot)
		// `panel:key` for expansion panels, bare key number for the master, so the
		// common single-panel case reads exactly as it did before.
		const lastMuted = last
			? [...last.entries()]
					.filter(([, muted]) => muted)
					.map(([key]) => key)
					.sort()
					.map((key) => (key.startsWith('0:') ? key.slice(2) : key))
			: []
		this.setVariableValues({
			mute_snapshot_slots: [...this.muteSnapshots.keys()].join(','),
			mute_snapshot_last: this.lastSnapshotSlot,
			mute_snapshot_last_muted: lastMuted.join(','),
			mute_snapshot_last_size: String(last ? last.size : 0),
		})
	}
}

runEntrypoint(RiedelRSP1232HLInstance, upgradeScripts)
