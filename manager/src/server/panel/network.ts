/**
 * Network settings edits, as pure functions over the bodies the panel sends.
 *
 * The panel replaces a whole block on update (all interfaces for
 * /NetworkSettings, all media ports for /MediaPortAssignment), so each edit
 * starts from what the panel last reported and changes one interface.
 * The same approach as the Companion module (`../src/main.ts`).
 */

export const PORTS = ['ETH1', 'ETH2', 'ETH3', 'ETH4'] as const

export interface AddressChange {
	interfaceId: string
	dhcp: boolean
	/** Blank keeps the panel's current value. */
	ip: string
	mask: string
	gateway: string
}

interface InterfaceSettings {
	interfaceId?: string
	dhcpActive?: boolean
	ipv4Settings?: Record<string, unknown>
	[field: string]: unknown
}

export function isIpv4(value: string): boolean {
	const parts = value.split('.')
	return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)
}

/** 255.255.255.0 -> 24. Throws for a mask with gaps, such as 255.0.255.0. */
export function maskToPrefix(mask: string): number {
	if (!isIpv4(mask)) throw new Error(`${mask} is not a subnet mask`)
	const bits = mask
		.split('.')
		.map((p) => Number(p).toString(2).padStart(8, '0'))
		.join('')
	if (!/^1*0*$/.test(bits)) throw new Error(`${mask} is not a subnet mask`)
	return bits.indexOf('0') === -1 ? 32 : bits.indexOf('0')
}

function interfaceList(settings: Record<string, unknown>): InterfaceSettings[] {
	const list = settings.networkInterfaceSettings
	return Array.isArray(list) ? (list as InterfaceSettings[]) : []
}

/** The settings block with one interface's address changed. The input is not modified. */
export function applyAddress(settings: Record<string, unknown>, change: AddressChange): Record<string, unknown> {
	const list = interfaceList(settings)
	const current = list.find((i) => i.interfaceId === change.interfaceId)
	if (!current) {
		const ids = list.map((i) => i.interfaceId).filter(Boolean)
		throw new Error(`panel has no ${change.interfaceId}${ids.length ? `; it has ${ids.join(', ')}` : ''}`)
	}
	const ipv4 = { ...current.ipv4Settings }
	if (!change.dhcp) {
		for (const [field, value] of [
			['IP address', change.ip],
			['gateway', change.gateway],
		] as const)
			if (value && !isIpv4(value)) throw new Error(`${field} ${value} is not an IPv4 address`)
		if (change.ip) ipv4.ipAddress = change.ip
		if (change.gateway) ipv4.defaultGateway = change.gateway
		if (change.mask) {
			ipv4.prefixLength = maskToPrefix(change.mask)
			ipv4.networkMaskConverted = change.mask
		}
	}
	const updated: InterfaceSettings = { ...current, dhcpActive: change.dhcp, ipv4Settings: ipv4 }
	return {
		...settings,
		networkInterfaceSettings: list.map((i) => (i === current ? updated : i)),
	}
}

/** `Media2` -> `media2ExternalPort`. */
function portField(interfaceId: string): string {
	return `${interfaceId.toLowerCase()}ExternalPort`
}

/** The assignment block with one media interface moved to another port. The input is not modified. */
export function applyPort(
	assignment: Record<string, unknown>,
	interfaceId: string,
	port: string,
): Record<string, unknown> {
	if (!(PORTS as readonly string[]).includes(port)) throw new Error(`${port} is not a port`)
	const field = portField(interfaceId)
	if (!(field in assignment)) {
		const media = Object.keys(assignment)
			.map((k) => /^media(\d+)ExternalPort$/.exec(k)?.[1])
			.filter(Boolean)
			.map((n) => `Media${n}`)
		throw new Error(`panel has no ${interfaceId}${media.length ? `; it has ${media.join(', ')}` : ''}`)
	}
	return { ...assignment, [field]: port }
}
