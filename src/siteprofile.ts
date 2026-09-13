/**
 * Deployment-specific values, kept out of the source tree.
 *
 * Race control addressing and seat names describe one customer's network. The
 * published module carries generic placeholders only; a site keeps its real
 * values in a JSON file that is never committed and never packaged. That way
 * there is exactly one build artifact, it is always safe to hand to a vendor or
 * to Bitfocus, and a deployment still gets its own names without an operator
 * retyping them into every connection.
 *
 * Looked for, in order:
 *   1. $SMARTPANEL_SITE_PROFILE       - explicit path, wins if set
 *   2. ~/.riedel-smartpanel/site-profile.json
 *
 * See site-profile.example.json for the shape. Anything missing or malformed
 * falls back to the built-in value and records a warning that the connection
 * logs on init - the module never fails to load because of this file, because a
 * panel that will not come up mid-show is worse than one with generic labels.
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface RaceControlScheme {
	subnet: string
	base: number
	stride: number
}

/** One dropdown entry: a stable numeric id and the name an operator reads. */
export interface SiteLabel {
	id: number
	label: string
}

export interface SiteProfile {
	scheme: RaceControlScheme
	sessions: SiteLabel[]
	positions: SiteLabel[]
}

export interface SiteProfileLoad {
	profile: SiteProfile
	/** Where the values came from, for the connection log. */
	source: string
	/** Whatever was rejected, in operator-readable terms. Logged once at init. */
	warnings: string[]
}

const PROFILE_ENV_VAR = 'SMARTPANEL_SITE_PROFILE'
const PROFILE_DEFAULT_PATH = join(homedir(), '.riedel-smartpanel', 'site-profile.json')

const BUILT_IN_SOURCE = 'built-in defaults'
const DEFAULT_COUNT = 5
const MIN_OCTET = 0
const MAX_OCTET = 255
const MAX_STRIDE = 50

/** Placeholders. Deliberately not any real deployment. */
export function genericProfile(): SiteProfile {
	return {
		scheme: { subnet: '10.0.0', base: 200, stride: 10 },
		sessions: numbered('Session'),
		positions: numbered('Position'),
	}
}

function numbered(word: string): SiteLabel[] {
	return Array.from({ length: DEFAULT_COUNT }, (_, index) => ({ id: index + 1, label: `${word} ${index + 1}` }))
}

function isSubnet(value: unknown): value is string {
	if (typeof value !== 'string') return false
	const octets = value.split('.')
	if (octets.length !== 3) return false
	return octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) >= MIN_OCTET && Number(octet) <= MAX_OCTET)
}

function isOctet(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= MIN_OCTET && value <= MAX_OCTET
}

function isStride(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_STRIDE
}

/**
 * Read one labelled list. Returns undefined - meaning "use the built-in" - for
 * anything it will not accept, rather than a half-populated dropdown.
 */
function readLabels(raw: unknown, what: string, warnings: string[]): SiteLabel[] | undefined {
	if (raw === undefined) return undefined
	if (!Array.isArray(raw) || raw.length === 0) {
		warnings.push(`site profile: "${what}" must be a non-empty array - using built-in ${what}`)
		return undefined
	}

	const seen = new Set<number>()
	const out: SiteLabel[] = []
	for (const entry of raw) {
		const id = (entry as { id?: unknown } | null)?.id
		const label = (entry as { label?: unknown } | null)?.label
		if (!Number.isInteger(id) || typeof label !== 'string' || label.trim() === '') {
			warnings.push(
				`site profile: every "${what}" entry needs an integer id and a non-empty label - using built-in ${what}`,
			)
			return undefined
		}
		if (seen.has(id as number)) {
			warnings.push(`site profile: duplicate "${what}" id ${String(id)} - using built-in ${what}`)
			return undefined
		}
		seen.add(id as number)
		out.push({ id: id as number, label: label.trim() })
	}
	return out
}

function readScheme(raw: unknown, warnings: string[]): RaceControlScheme {
	const fallback = genericProfile().scheme
	const given = (raw ?? {}) as Record<string, unknown>

	if (given.subnet !== undefined && !isSubnet(given.subnet)) {
		warnings.push(`site profile: "scheme.subnet" must be three octets such as "10.0.0" - using ${fallback.subnet}`)
	}
	if (given.base !== undefined && !isOctet(given.base)) {
		warnings.push(`site profile: "scheme.base" must be an integer ${MIN_OCTET}-${MAX_OCTET} - using ${fallback.base}`)
	}
	if (given.stride !== undefined && !isStride(given.stride)) {
		warnings.push(`site profile: "scheme.stride" must be an integer 1-${MAX_STRIDE} - using ${fallback.stride}`)
	}

	return {
		subnet: isSubnet(given.subnet) ? given.subnet : fallback.subnet,
		base: isOctet(given.base) ? given.base : fallback.base,
		stride: isStride(given.stride) ? given.stride : fallback.stride,
	}
}

/**
 * Parse profile JSON. Exported so it can be exercised without touching the
 * filesystem. Returns undefined when the document is unusable as a whole.
 */
export function parseSiteProfile(text: string, source: string, warnings: string[]): SiteProfile | undefined {
	let raw: unknown
	try {
		raw = JSON.parse(text)
	} catch (error) {
		warnings.push(`site profile ${source}: not valid JSON (${(error as Error).message}) - using ${BUILT_IN_SOURCE}`)
		return undefined
	}
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		warnings.push(`site profile ${source}: expected a JSON object - using ${BUILT_IN_SOURCE}`)
		return undefined
	}

	const fallback = genericProfile()
	const given = raw as Record<string, unknown>
	const profile: SiteProfile = {
		scheme: readScheme(given.scheme, warnings),
		sessions: readLabels(given.sessions, 'sessions', warnings) ?? fallback.sessions,
		positions: readLabels(given.positions, 'positions', warnings) ?? fallback.positions,
	}

	// Positions are spaced `stride` apart, so a session offset at or beyond the
	// stride lands on the next position's block - two seats resolving to one
	// address. Worth saying out loud; the profile is still usable.
	const maxSession = Math.max(...profile.sessions.map((session) => session.id))
	if (maxSession >= profile.scheme.stride) {
		warnings.push(
			`site profile ${source}: highest session id (${maxSession}) is not below stride (${profile.scheme.stride}), ` +
				'so addresses for adjacent positions overlap - raise the stride or renumber the sessions',
		)
	}

	return profile
}

export function loadSiteProfile(): SiteProfileLoad {
	const warnings: string[] = []
	const explicit = process.env[PROFILE_ENV_VAR]?.trim()
	const path = explicit || PROFILE_DEFAULT_PATH

	let text: string
	try {
		text = readFileSync(path, 'utf8')
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code
		// The well-known path being absent is the normal case for most sites and
		// is not worth a warning. An explicit path that is not there is a typo.
		if (code !== 'ENOENT') {
			warnings.push(
				`site profile ${path}: could not be read (${code ?? (error as Error).message}) - using ${BUILT_IN_SOURCE}`,
			)
		} else if (explicit) {
			warnings.push(
				`site profile: ${PROFILE_ENV_VAR} points at ${path}, which does not exist - using ${BUILT_IN_SOURCE}`,
			)
		}
		return { profile: genericProfile(), source: BUILT_IN_SOURCE, warnings }
	}

	const profile = parseSiteProfile(text, path, warnings)
	if (!profile) return { profile: genericProfile(), source: BUILT_IN_SOURCE, warnings }
	return { profile, source: path, warnings }
}

/** Resolved once at module load; reading a small local file is cheap and sync. */
export const SITE_PROFILE: SiteProfileLoad = loadSiteProfile()
