import WebSocket from 'ws'
import type { RaceControlScheme } from '../../shared/types.js'

/**
 * Race control addressing: each seat owns a block of `stride` addresses and
 * each session picks one address in that block. Only the address for the
 * session currently running answers.
 *
 *     last octet = base + (position - 1) * stride + session
 */
export function raceControlIp(scheme: RaceControlScheme, position: number, session: number): string {
	return `${scheme.subnet}.${scheme.base + (position - 1) * scheme.stride + session}`
}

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

/** Probe every session address for a seat at once and return the one that answers. */
export async function resolveSeat(
	scheme: RaceControlScheme,
	position: number,
	port: number,
	timeoutMs = 2000,
): Promise<ResolvedSeat | undefined> {
	const candidates = scheme.sessions.map((s) => ({ session: s.id, host: raceControlIp(scheme, position, s.id) }))
	const results = await Promise.all(candidates.map(async (c) => ({ ...c, ok: await probe(c.host, port, timeoutMs) })))
	const hit = results.find((r) => r.ok)
	return hit ? { session: hit.session, host: hit.host } : undefined
}
