import { EventEmitter } from 'node:events'

/**
 * Live variable values, keyed `namespace:name`.
 *
 * Changes are coalesced and emitted as one `changes` event per tick, so a
 * display frame that updates 32 keys becomes one message to the browser.
 * A null value in a change set means the variable was removed.
 */
export class VariableStore extends EventEmitter {
	private values = new Map<string, string>()
	private pending = new Map<string, string | null>()
	private flushTimer: NodeJS.Timeout | null = null

	constructor(private readonly flushMs = 100) {
		super()
	}

	get(namespace: string, name: string): string | undefined {
		return this.values.get(`${namespace}:${name}`)
	}

	set(namespace: string, values: Record<string, string>): void {
		for (const [name, value] of Object.entries(values)) {
			const id = `${namespace}:${name}`
			if (this.values.get(id) === value) continue
			this.values.set(id, value)
			this.queue(id, value)
		}
	}

	/** Remove every variable in a namespace, or only those whose name matches. */
	clear(namespace: string, match?: (name: string) => boolean): void {
		const prefix = `${namespace}:`
		for (const id of [...this.values.keys()]) {
			if (!id.startsWith(prefix)) continue
			if (match && !match(id.slice(prefix.length))) continue
			this.values.delete(id)
			this.queue(id, null)
		}
	}

	snapshot(): Record<string, string> {
		return Object.fromEntries(this.values)
	}

	private queue(id: string, value: string | null): void {
		this.pending.set(id, value)
		if (this.flushTimer) return
		this.flushTimer = setTimeout(() => {
			this.flushTimer = null
			const changes = Object.fromEntries(this.pending)
			this.pending.clear()
			this.emit('changes', changes)
		}, this.flushMs)
	}
}
