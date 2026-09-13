/**
 * Network interface addressing helpers.
 *
 * Which interfaces a panel has is discovered from the panel, not hardcoded.
 * An RSP-1232HL reports Config1, Media1 and Media2; a model with more media
 * ports reports more, and it picks them up with no code change here.
 *
 * Two responses the module already fetches carry the answer:
 *
 *   /NetworkSettings/FetchNetworkSettings
 *       networkInterfaceSettings[].interfaceId - every configurable interface
 *
 *   /MediaPortAssignment/FetchMediaPortAssignment
 *       media<n>ExternalPort / media<n>Speed - the media interfaces, plus the
 *       physical ETH port each is currently mapped onto
 *
 * Expansion1 is the exception: it answers /NetworkStatus but never appears in
 * networkInterfaceSettings, so it stays in the bootstrap list below.
 */

/**
 * Interfaces probed before discovery has told us anything. Every current model
 * has these, and asking for one a panel lacks is harmless - the panel answers
 * with an empty body, which the handlers ignore.
 */
export const BOOTSTRAP_INTERFACES = ['Config1', 'Media1', 'Media2', 'Expansion1']

/**
 * Physical ports a media interface can be assigned to, as offered by the
 * panel's own web UI (`portOptions` in its bundle). ETH1/ETH2 are RJ45,
 * ETH3/ETH4 are SFP.
 */
export const EXTERNAL_PORT_CHOICES = ['ETH1', 'ETH2', 'ETH3', 'ETH4'].map((id) => ({ id, label: id }))

/** Speed setting for a media port. The UI only ever sends 'Auto'. */
export const DEFAULT_PORT_SPEED = 'Auto'

/**
 * Variable id for an interface reading, e.g. ('Media2', 'link_status') ->
 * 'media2_link_status'. Lower-casing the interface id reproduces the names
 * that already exist, so nothing a user has on a button changes.
 */
export function interfaceVariableId(interfaceId: string, suffix: string): string {
	return `${interfaceId.toLowerCase()}_${suffix}`
}

/**
 * Key used by /MediaPortAssignment for a media interface field,
 * e.g. ('Media2', 'Speed') -> 'media2Speed'.
 */
export function mediaPortField(interfaceId: string, field: string): string {
	return `${interfaceId.toLowerCase()}${field}`
}

/** Media interfaces carry a port assignment and a speed; others do not. */
export function isMediaInterface(interfaceId: string): boolean {
	return /^Media\d+$/i.test(interfaceId)
}

/**
 * Expansion links report a MAC and a link state but have no IP configuration,
 * so they get no address variable and are not offered as an IP target.
 */
export function isExpansionInterface(interfaceId: string): boolean {
	return /^Expansion\d+$/i.test(interfaceId)
}

/** True if the panel reports an IPv4 address for this interface. */
export function hasIpVariable(interfaceId: string): boolean {
	return !isExpansionInterface(interfaceId)
}

/**
 * Media interfaces named by a /MediaPortAssignment body. The panel sends one
 * `media<n>ExternalPort` / `media<n>Speed` pair per media port it actually
 * has, so the key set *is* the list - two on an RSP-1232HL, more on a model
 * with more ports.
 */
export function mediaInterfacesFromAssignment(assignment: Record<string, unknown>): string[] {
	const found = new Set<string>()
	for (const key of Object.keys(assignment)) {
		const match = /^media(\d+)(?:ExternalPort|Speed)$/.exec(key)
		if (match) found.add(`Media${match[1]}`)
	}
	return sortInterfaces([...found])
}

/**
 * Stable display order: Config first, then media ports by number, then
 * expansion links. Keeps dropdowns and the variable list predictable however
 * discovery happened to arrive.
 */
export function sortInterfaces(interfaceIds: string[]): string[] {
	const rank = (id: string): number => (isExpansionInterface(id) ? 2 : isMediaInterface(id) ? 1 : 0)
	const index = (id: string): number => Number(/(\d+)$/.exec(id)?.[1] ?? 0)
	return [...new Set(interfaceIds)].sort((a, b) => rank(a) - rank(b) || index(a) - index(b) || a.localeCompare(b))
}

/** Dropdown choices for a discovered interface list. */
export function interfaceChoices(interfaceIds: string[]): Array<{ id: string; label: string }> {
	return interfaceIds.map((id) => ({ id, label: id }))
}
