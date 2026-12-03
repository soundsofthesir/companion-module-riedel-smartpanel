import { EventEmitter } from 'node:events'
import type { LogEntry } from '../shared/types.js'

const KEEP = 500

/** In-memory event log, mirrored to stdout so journalctl keeps the history. */
export class Logger extends EventEmitter {
	private entries: LogEntry[] = []

	info(source: string, message: string): void {
		this.add('info', source, message)
	}

	warn(source: string, message: string): void {
		this.add('warn', source, message)
	}

	error(source: string, message: string): void {
		this.add('error', source, message)
	}

	recent(): LogEntry[] {
		return [...this.entries]
	}

	private add(level: LogEntry['level'], source: string, message: string): void {
		const entry: LogEntry = { at: Date.now(), level, source, message }
		this.entries = [...this.entries.slice(-(KEEP - 1)), entry]
		process.stdout.write(`${level.toUpperCase()} [${source}] ${message}\n`)
		this.emit('entry', entry)
	}
}
