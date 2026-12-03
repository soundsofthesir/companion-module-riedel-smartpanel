import type { RaceControlScheme, Seat, SeatPattern } from './types.js'

/** Address for the seat at `index` (0-based, table order) in a session, from the pattern. */
export function patternIp(pattern: SeatPattern, index: number, session: number): string {
	return `${pattern.subnet}.${pattern.base + index * pattern.stride + session}`
}

/** Every seat's addresses recomputed from the pattern, in table order. */
export function fillFromPattern(scheme: RaceControlScheme): Seat[] {
	return scheme.seats.map((seat, index) => ({
		...seat,
		ips: Object.fromEntries(scheme.sessions.map((s) => [String(s.id), patternIp(scheme.pattern, index, s.id)])),
	}))
}

/** Addresses used by more than one seat or session, with where they are used. */
export function duplicateIps(scheme: RaceControlScheme): Array<{ ip: string; where: string[] }> {
	const seen = new Map<string, string[]>()
	for (const seat of scheme.seats) {
		for (const session of scheme.sessions) {
			const ip = seat.ips[String(session.id)]?.trim()
			if (!ip) continue
			seen.set(ip, [...(seen.get(ip) ?? []), `${seat.label} / ${session.label}`])
		}
	}
	return [...seen].filter(([, where]) => where.length > 1).map(([ip, where]) => ({ ip, where }))
}
