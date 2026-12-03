import { useSyncExternalStore } from 'react'
import type { ActionStep, KeyRef } from '../shared/types'
import type { KeyRules } from './api'
import { newId } from './model'

/**
 * A clipboard kept in localStorage, shared by every editor on the page and by
 * other tabs, and kept across reloads.
 */
function storedValue<T>(storageKey: string, empty: T, valid: (v: unknown) => v is T) {
	const listeners = new Set<() => void>()
	let cached: { raw: string | null; value: T } = { raw: null, value: empty }

	const read = (): T => {
		const raw = localStorage.getItem(storageKey)
		if (raw === cached.raw) return cached.value
		let value = empty
		try {
			const parsed: unknown = raw ? JSON.parse(raw) : empty
			if (valid(parsed)) value = parsed
		} catch {
			localStorage.removeItem(storageKey)
		}
		cached = { raw, value }
		return value
	}
	const subscribe = (listener: () => void): (() => void) => {
		listeners.add(listener)
		window.addEventListener('storage', listener)
		return () => {
			listeners.delete(listener)
			window.removeEventListener('storage', listener)
		}
	}
	const write = (value: T | null): void => {
		if (value === null) localStorage.removeItem(storageKey)
		else localStorage.setItem(storageKey, JSON.stringify(value))
		listeners.forEach((l) => l())
	}
	return { write, use: (): T => useSyncExternalStore(subscribe, read) }
}

const actions = storedValue<ActionStep[]>('pm-action-clipboard', [], (v): v is ActionStep[] => Array.isArray(v))

export const copyActions = (steps: ActionStep[]): void => actions.write(steps)
export const useActionClipboard = actions.use

/** Copies of the clipboard with fresh ids, ready to insert. */
export const pasteable = (steps: ActionStep[]): ActionStep[] =>
	steps.map((s) => ({ ...s, id: newId(), options: { ...s.options } }))

export interface CopiedKey {
	source: KeyRef
	/** Shown on the paste button, e.g. "F1-DRD key 5". */
	label: string
	rules: KeyRules
	move: boolean
}

const keys = storedValue<CopiedKey | null>(
	'pm-key-clipboard',
	null,
	(v): v is CopiedKey | null => v === null || (typeof v === 'object' && Array.isArray((v as CopiedKey).rules)),
)

export const copyKey = (copied: CopiedKey | null): void => keys.write(copied)
export const useKeyClipboard = keys.use

/** Move the item at `from` so it lands at index `to` of the result. */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
	const next = [...items]
	const [item] = next.splice(from, 1)
	next.splice(to, 0, item)
	return next
}
