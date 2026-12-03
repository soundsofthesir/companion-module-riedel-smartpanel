import type { KeyState, LinkState, PanelConfig, PanelStatus } from '../shared/types'

import { subPanelPrefix } from '../shared/keys'

export { subPanelPrefix }

/** A key's live state, read back from the panel's variables. */
export function keyStateFrom(vars: Record<string, string>, slug: string, sub: number, key: number): KeyState {
	const v = (name: string): string | undefined => vars[`${slug}:${subPanelPrefix(sub)}key_${key}_${name}`]
	const muted = v('muted')
	const volume = v('volume')
	return {
		muted: muted === undefined ? undefined : muted === 'true',
		volume: volume === undefined || volume === '' ? undefined : Number(volume) / 100,
		lever: v('lever'),
		button: v('button'),
	}
}

/** Keys on an attached panel: 32 on the master, 16 on an expansion panel. */
export const keyCount = (sub: number): number => (sub === 0 ? 32 : 16)

export function subPanelLabel(sub: number): string {
	return sub === 0 ? 'Master' : `Expansion ${sub}`
}

export const LINK_LABEL: Record<LinkState, string> = {
	disabled: 'Disabled',
	resolving: 'Finding seat',
	connecting: 'Connecting',
	connected: 'Connected',
	disconnected: 'Disconnected',
	no_address: 'No session online',
}

export function linkTone(status: PanelStatus | undefined): 'ok' | 'warn' | 'bad' | 'off' {
	if (!status || status.link === 'disabled') return 'off'
	if (status.link === 'connected') return status.keys === 'disconnected' ? 'warn' : 'ok'
	if (status.link === 'connecting' || status.link === 'resolving') return 'warn'
	return 'bad'
}

export function panelAddress(panel: PanelConfig, seatLabel: (id: number) => string): string {
	return panel.target.mode === 'ip' ? panel.target.host : seatLabel(panel.target.position)
}

export function newId(): string {
	return Math.random().toString(36).slice(2, 10)
}

/** Lower-case variable id suggested from a panel name: "RC1-RD" -> "rc1_rd". */
export function slugFrom(name: string): string {
	return name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '')
		.slice(0, 32)
}
