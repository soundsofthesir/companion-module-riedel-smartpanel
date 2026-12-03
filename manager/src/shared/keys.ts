/** Largest key number on any Smart Panel (RSP-1232HL master). */
export const MAX_KEY = 32

/**
 * Parse a key specification such as "1-8" or "1,3,5-7" into sorted 1-based
 * key numbers. Numbers outside 1-32 are dropped, so a typo narrows the set
 * rather than reaching a key the panel does not have.
 */
export function parseKeySpec(spec: string): number[] {
	const out = new Set<number>()
	for (const part of spec.split(',')) {
		const token = part.trim()
		if (!token) continue
		const range = /^(\d+)\s*-\s*(\d+)$/.exec(token)
		if (range) {
			const a = parseInt(range[1], 10)
			const b = parseInt(range[2], 10)
			for (let key = Math.min(a, b); key <= Math.max(a, b); key++) out.add(key)
		} else if (/^\d+$/.test(token)) {
			out.add(parseInt(token, 10))
		}
	}
	return [...out].filter((key) => key >= 1 && key <= MAX_KEY).sort((a, b) => a - b)
}

/** The shortest spec for a set of keys, e.g. [1,2,3,5] -> "1-3,5". */
export function formatKeySpec(keys: number[]): string {
	const sorted = [...new Set(keys)].sort((a, b) => a - b)
	const parts: string[] = []
	for (let i = 0; i < sorted.length; i++) {
		const start = sorted[i]
		while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++
		parts.push(start === sorted[i] ? String(start) : `${start}-${sorted[i]}`)
	}
	return parts.join(',')
}

/** Keys on an attached panel: 32 on the master, 16 on an expansion panel. */
export const keysOn = (subPanel: number): number => (subPanel === 0 ? MAX_KEY : 16)

/** Variable prefix for an attached panel: none for the master, `p2_` for expansion 2. Matches the Companion module. */
export function subPanelPrefix(subPanel: number): string {
	return subPanel === 0 ? '' : `p${subPanel}_`
}
