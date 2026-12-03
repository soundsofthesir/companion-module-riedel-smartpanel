import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface ImportCandidate {
	label: string
	host: string
	port: number
	enabled: boolean
	monitorKeys: boolean
	readDisplays: boolean
	artist?: { node: number; port: number }
}

const DB_PATH = process.env.COMPANION_DB ?? join(homedir(), '.config/companion-nodejs/v5.0/db.sqlite')

/**
 * List the Smart Panel connections already set up in Companion, so they can be
 * added here without retyping. Opens Companion's database read-only; it never
 * writes to it.
 */
export async function listCompanionPanels(): Promise<ImportCandidate[]> {
	if (!existsSync(DB_PATH)) throw new Error(`Companion database not found at ${DB_PATH}`)
	const { DatabaseSync } = await import('node:sqlite')
	const db = new DatabaseSync(DB_PATH, { readOnly: true })
	try {
		const rows = db.prepare('SELECT value FROM instances').all() as Array<{ value: string }>
		const out: ImportCandidate[] = []
		for (const row of rows) {
			const instance = JSON.parse(row.value) as {
				moduleId?: string
				label?: string
				enabled?: boolean
				config?: Record<string, unknown>
			}
			if (instance.moduleId !== 'riedel-smartpanel' || !instance.config) continue
			const c = instance.config
			const node = Number(c.artistNode ?? 0)
			const port = Number(c.artistPort ?? 0)
			out.push({
				label: instance.label ?? '',
				host: String(c.host ?? ''),
				port: Number(c.port ?? 80),
				enabled: instance.enabled !== false,
				monitorKeys: c.enableKeyEvents === true,
				readDisplays: c.enableMuteState === true,
				artist: node || port ? { node, port } : undefined,
			})
		}
		return out.sort((a, b) => a.label.localeCompare(b.label))
	} finally {
		db.close()
	}
}
