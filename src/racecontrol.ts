/**
 * Race control panel addressing.
 *
 * A race control position keeps the same physical seat across championships, but
 * each championship runs on its own address. The last octet encodes both:
 *
 *     octet = base + (position - 1) * stride + session
 *
 * So each position owns a block of `stride` addresses and each session picks one
 * address out of that block. Only one address per position is live at a time -
 * the one for the session currently running. Sessions are NOT necessarily the
 * same across positions, so each position is resolved on its own rather than
 * from one global setting.
 *
 * Every value here is site-specific and therefore not in this file: the scheme,
 * the session names and the seat names all come from the deployment's site
 * profile, falling back to generic placeholders. See siteprofile.ts.
 */

import { SITE_PROFILE, type RaceControlScheme, type SiteLabel } from './siteprofile.js'

export type { RaceControlScheme } from './siteprofile.js'

const { profile } = SITE_PROFILE

export const DEFAULT_SCHEME: RaceControlScheme = profile.scheme

/** Session offsets. The id is the value added to the position's base octet. */
export const RACE_CONTROL_SESSIONS: SiteLabel[] = [...profile.sessions]

/**
 * Seats, in the order their address block runs. Labels come from the site
 * profile so a dropdown reads the same way as the connection labels on site.
 * Nothing is derived from them.
 */
export const RACE_CONTROL_POSITIONS: SiteLabel[] = [...profile.positions]

/**
 * Sentinel session meaning "whichever one is online". This is the whole point:
 * a button can target a seat without knowing which championship is loaded.
 */
export const SESSION_AUTO = 0

export const POSITION_CHOICES = RACE_CONTROL_POSITIONS.map((p) => ({ id: p.id, label: p.label }))

export const SESSION_CHOICES = [
	{ id: SESSION_AUTO, label: 'Auto - whichever session is online' },
	...RACE_CONTROL_SESSIONS,
]

export function sessionLabel(session: number): string {
	return RACE_CONTROL_SESSIONS.find((s) => s.id === session)?.label ?? `Session ${session}`
}

/** Address of one position in one session. */
export function raceControlIp(scheme: RaceControlScheme, position: number, session: number): string {
	return `${scheme.subnet}.${scheme.base + (position - 1) * scheme.stride + session}`
}

/** Every session address for a position, in session order - the probe candidates. */
export function sessionCandidates(scheme: RaceControlScheme, position: number): Array<{ session: number; ip: string }> {
	return RACE_CONTROL_SESSIONS.map((s) => ({ session: s.id, ip: raceControlIp(scheme, position, s.id) }))
}

/** Variable id prefix for a position, e.g. 'rc_panel1_'. */
export function positionVariablePrefix(position: number): string {
	return `rc_panel${position}_`
}
