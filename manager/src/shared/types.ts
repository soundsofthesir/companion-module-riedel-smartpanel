/**
 * Types shared by the server and the browser. Everything here is plain data
 * that crosses the HTTP API or the live socket as JSON.
 */

/** How the manager finds a panel on the network. */
export type PanelTarget =
	| { mode: 'ip'; host: string }
	/** Race control seat: the address depends on which session is online. */
	| { mode: 'raceControl'; seat: number }

export interface ArtistAddress {
	node: number
	port: number
}

export interface PanelConfig {
	id: string
	name: string
	/** Variable namespace, e.g. `rc1` gives `$(rc1:key_5_muted)`. */
	slug: string
	target: PanelTarget
	port: number
	enabled: boolean
	/** Open the /live-view socket for key, lever and dial events. */
	monitorKeys: boolean
	/** Decode key displays to read mute state and volume. */
	readDisplays: boolean
	/** Keys that publish variables and fire rules, per attached panel (0 = master, 1-4 = expansion). */
	watchedKeys: Record<string, string>
	/** This panel's address in Artist, for page-independent mutes over RRCS. */
	artist?: ArtistAddress
}

export type Trigger = 'press' | 'release' | 'lever_up' | 'lever_down' | 'lever_centre' | 'turn'

export const TRIGGERS: Array<{ id: Trigger; label: string }> = [
	{ id: 'press', label: 'Button pressed' },
	{ id: 'release', label: 'Button released' },
	{ id: 'lever_up', label: 'Lever up' },
	{ id: 'lever_down', label: 'Lever down' },
	{ id: 'lever_centre', label: 'Lever centre' },
	{ id: 'turn', label: 'Dial turned' },
]

export type ActionType =
	| 'key_toggle_mute'
	| 'key_mute'
	| 'key_unmute'
	| 'key_press'
	| 'volume_step'
	| 'artist_mute'
	| 'identify'
	| 'reboot'
	| 'network_address'
	| 'network_port'
	| 'set_variable'
	| 'companion_press'
	| 'companion_set_variable'
	| 'http_request'
	| 'delay'
	| 'log'

export type OptionValue = string | number | boolean

export interface ActionStep {
	id: string
	type: ActionType
	options: Record<string, OptionValue>
}

export interface Rule {
	id: string
	panelId: string
	/** 0 = master, 1-4 = expansion panel. */
	subPanel: number
	/** 1-based key number. */
	key: number
	trigger: Trigger
	enabled: boolean
	name: string
	/** Optional expression, e.g. `$(rc1:key_3_muted) == true`. Empty runs always. */
	condition: string
	/** Each fire runs the next step's actions, then wraps back to the first. One step runs every time. */
	steps: ActionStep[][]
}

/** One key: panel, attached panel (0 is the master) and key number. */
export interface KeyRef {
	panelId: string
	subPanel: number
	key: number
}

export interface Label {
	id: number
	label: string
}

export interface Seat extends Label {
	/** Address per session id. An empty or missing entry means the seat has no panel in that session. */
	ips: Record<string, string>
}

/** Fills the seat table when addresses follow `base + (seat - 1) * stride + session`. */
export interface SeatPattern {
	subnet: string
	base: number
	stride: number
}

export interface RaceControlScheme {
	sessions: Label[]
	seats: Seat[]
	pattern: SeatPattern
}

export interface Settings {
	/** Base URL of Companion's HTTP API, for Companion variables and button presses. */
	companionUrl: string
	/** Companion variables shown on the Variables page, as `label:name`. */
	companionWatch: string[]
	rrcs: { host: string; port: number }
	raceControl: RaceControlScheme
	/** Empty means no login. Stored as a salted hash, never in clear. */
	passwordHash: string
}

export type LinkState = 'disabled' | 'resolving' | 'connecting' | 'connected' | 'disconnected' | 'no_address'

export interface PanelStatus {
	id: string
	link: LinkState
	keys: 'off' | 'connected' | 'disconnected'
	host: string
	error: string
	/** Attached panels reported by the device, master first. */
	subPanels: number[]
	since: number
}

export interface KeyState {
	muted?: boolean
	volume?: number
	lever?: string
	button?: string
}

export interface LogEntry {
	at: number
	level: 'info' | 'warn' | 'error'
	source: string
	message: string
}

/** Messages the server pushes to the browser on /live. */
export type LiveMessage =
	| {
			type: 'snapshot'
			panels: PanelConfig[]
			rules: Rule[]
			status: PanelStatus[]
			variables: Record<string, string>
			log: LogEntry[]
			settings: PublicSettings
	  }
	| { type: 'variables'; changes: Record<string, string | null> }
	| { type: 'status'; status: PanelStatus }
	| { type: 'log'; entry: LogEntry }
	| { type: 'config'; panels: PanelConfig[]; rules: Rule[]; settings: PublicSettings }

export type PublicSettings = Omit<Settings, 'passwordHash'> & { hasPassword: boolean }
