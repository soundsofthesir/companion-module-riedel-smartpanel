import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ActionStep, PanelConfig, RaceControlScheme, Rule, Settings } from '../shared/types.js'
import { fillFromPattern } from '../shared/seats.js'

export interface Data {
	version: 1
	panels: PanelConfig[]
	rules: Rule[]
	/** User variables, `$(custom:name)`. */
	custom: Record<string, string>
	settings: Settings
}

export const DEFAULT_SETTINGS: Settings = {
	companionUrl: 'http://127.0.0.1:8000',
	companionWatch: [],
	rrcs: { host: '', port: 8193 },
	raceControl: defaultScheme(),
	passwordHash: '',
}

function defaultScheme(): RaceControlScheme {
	const scheme: RaceControlScheme = {
		sessions: [1, 2, 3, 4, 5].map((id) => ({ id, label: `Session ${id}` })),
		seats: [1, 2, 3, 4, 5].map((id) => ({ id, label: `Seat ${id}`, ips: {} })),
		pattern: { subnet: '10.0.0', base: 200, stride: 10 },
	}
	return { ...scheme, seats: fillFromPattern(scheme) }
}

/** Shape written before seats had their own address table. */
interface LegacyScheme {
	subnet: string
	base: number
	stride: number
	sessions: RaceControlScheme['sessions']
	positions: Array<{ id: number; label: string }>
}

/**
 * Bring a file from an older version up to date: seats used to be computed
 * from subnet/base/stride and panels pointed at a `position`. The computed
 * addresses become the seat table, so nothing changes on the wire.
 */
export function migrate(parsed: Partial<Data>): Data {
	const settings = { ...DEFAULT_SETTINGS, ...parsed.settings } as Settings
	const rc = settings.raceControl as RaceControlScheme | LegacyScheme
	if ('positions' in rc) {
		const pattern = { subnet: rc.subnet, base: rc.base, stride: rc.stride }
		const scheme: RaceControlScheme = {
			sessions: rc.sessions,
			seats: rc.positions.map((p) => ({ ...p, ips: {} })),
			pattern,
		}
		// The old formula used the seat id, not the row, so keep that for existing seats.
		settings.raceControl = {
			...scheme,
			seats: scheme.seats.map((seat) => ({
				...seat,
				ips: Object.fromEntries(
					scheme.sessions.map((s) => [String(s.id), `${pattern.subnet}.${pattern.base + (seat.id - 1) * pattern.stride + s.id}`]),
				),
			})),
		}
	}
	const panels = (parsed.panels ?? []).map((p) => {
		const target = p.target as PanelConfig['target'] | { mode: 'raceControl'; position: number }
		return 'position' in target ? { ...p, target: { mode: 'raceControl' as const, seat: target.position } } : p
	})
	return { ...emptyData(), ...parsed, panels, rules: (parsed.rules ?? []).map(migrateRule), settings }
}

/**
 * Older rules had one action list (now a rule with one step), and mute was
 * one action with a mode (now toggle, mute and unmute actions).
 */
function migrateRule(stored: Rule & { actions?: ActionStep[] }): Rule {
	const { actions, ...rule } = stored
	const steps = rule.steps ?? [actions ?? []]
	return { ...rule, steps: steps.map((list) => list.map(migrateMute)) }
}

function migrateMute(a: ActionStep): ActionStep {
	if (a.type !== 'key_mute' || !('mode' in a.options)) return a
	const { mode, ...options } = a.options
	const type = mode === 'toggle' ? 'key_toggle_mute' : mode === 'off' ? 'key_unmute' : 'key_mute'
	return { ...a, type, options }
}

function emptyData(): Data {
	return { version: 1, panels: [], rules: [], custom: {}, settings: DEFAULT_SETTINGS }
}

/**
 * The whole configuration in one JSON file. Writes go to a temporary file
 * that is renamed over the old one, so a crash mid-write leaves the previous
 * version intact.
 */
export class Store {
	private data: Data

	constructor(private readonly path: string) {
		this.data = this.load()
	}

	get(): Data {
		return this.data
	}

	update(change: (data: Data) => Data): Data {
		this.data = change(this.data)
		this.save()
		return this.data
	}

	private load(): Data {
		let raw: string
		try {
			raw = readFileSync(this.path, 'utf8')
		} catch {
			return emptyData()
		}
		return migrate(JSON.parse(raw) as Partial<Data>)
	}

	private save(): void {
		mkdirSync(dirname(this.path), { recursive: true })
		const tmp = `${this.path}.tmp`
		writeFileSync(tmp, JSON.stringify(this.data, null, '\t'))
		renameSync(tmp, this.path)
	}
}
