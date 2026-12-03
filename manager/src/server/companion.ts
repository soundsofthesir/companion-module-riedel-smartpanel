/**
 * Companion's HTTP API: read any Companion variable, press buttons and set
 * custom variables. Companion must have its HTTP API enabled (it is by default).
 */

const TIMEOUT_MS = 3000
/** Reads within this window share one request, so a burst of rules does not hammer Companion. */
const CACHE_MS = 500

export class CompanionClient {
	private cache = new Map<string, { at: number; value: Promise<string | undefined> }>()

	constructor(private readonly baseUrl: () => string) {}

	async getVariable(connection: string, name: string): Promise<string | undefined> {
		const id = `${connection}:${name}`
		const hit = this.cache.get(id)
		if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
		const value = this.request('GET', `/api/variable/${enc(connection)}/${enc(name)}/value`)
			.then((text) => text)
			.catch(() => undefined)
		this.cache.set(id, { at: Date.now(), value })
		return value
	}

	async press(page: number, row: number, column: number, mode: 'press' | 'down' | 'up'): Promise<void> {
		await this.request('POST', `/api/location/${page}/${row}/${column}/${mode}`)
	}

	async setCustomVariable(name: string, value: string): Promise<void> {
		await this.request('POST', `/api/custom-variable/${enc(name)}/value?value=${encodeURIComponent(value)}`)
	}

	private async request(method: string, path: string): Promise<string> {
		const res = await fetch(`${this.baseUrl().replace(/\/$/, '')}${path}`, {
			method,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		})
		const text = await res.text()
		if (!res.ok) throw new Error(`Companion ${method} ${path}: HTTP ${res.status} ${text.slice(0, 120)}`)
		return text
	}
}

const enc = encodeURIComponent
