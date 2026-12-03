import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { PanelConfig, Rule, Settings } from '../shared/types.js'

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
	raceControl: {
		subnet: '10.0.0',
		base: 200,
		stride: 10,
		sessions: [1, 2, 3, 4, 5].map((id) => ({ id, label: `Session ${id}` })),
		positions: [1, 2, 3, 4, 5].map((id) => ({ id, label: `Seat ${id}` })),
	},
	passwordHash: '',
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
		const parsed = JSON.parse(raw) as Partial<Data>
		return {
			...emptyData(),
			...parsed,
			settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
		}
	}

	private save(): void {
		mkdirSync(dirname(this.path), { recursive: true })
		const tmp = `${this.path}.tmp`
		writeFileSync(tmp, JSON.stringify(this.data, null, '\t'))
		renameSync(tmp, this.path)
	}
}
