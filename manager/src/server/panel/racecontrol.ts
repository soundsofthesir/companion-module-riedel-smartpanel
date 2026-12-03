import WebSocket from 'ws'
import type { RaceControlScheme } from '../../shared/types.js'

export interface ResolvedSeat {
	session: number
	host: string
}

/** True when a panel accepts a WebSocket at this address within the timeout. */
export function probe(host: string, port: number, timeoutMs: number): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false
		const socket = new WebSocket(`ws://${host}:${port}/websocket`, { handshakeTimeout: timeoutMs })
		const finish = (ok: boolean): void => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			socket.removeAllListeners()
			socket.on('error', () => undefined)
			socket.terminate()
			resolve(ok)
		}
		const timer = setTimeout(() => finish(false), timeoutMs)
		socket.on('open', () => finish(true))
		socket.on('error', () => finish(false))
	})
}

/**
 * A race control seat has one address per session and only the session that
 * is running answers. Probe them all at once and return the one that does.
 */
export async function resolveSeat(
	scheme: RaceControlScheme,
	seatId: number,
	port: number,
	timeoutMs = 2000,
): Promise<ResolvedSeat | undefined> {
	const seat = scheme.seats.find((s) => s.id === seatId)
	if (!seat) return undefined
	const candidates = scheme.sessions
		.map((s) => ({ session: s.id, host: (seat.ips[String(s.id)] ?? '').trim() }))
		.filter((c) => c.host !== '')
	const results = await Promise.all(candidates.map(async (c) => ({ ...c, ok: await probe(c.host, port, timeoutMs) })))
	const hit = results.find((r) => r.ok)
	return hit ? { session: hit.session, host: hit.host } : undefined
}
