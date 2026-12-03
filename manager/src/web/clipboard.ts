import { useSyncExternalStore } from 'react'
import type { ActionStep, KeyRef } from '../shared/types'
import type { KeyRules } from './api'
import { newId } from './model'

/** Copied actions and keys can be pasted for this long after copying. */
export const CLIPBOARD_TTL_MS = 10 * 60_000

interface Stored<T> {
	at: number
	value: T
}

/** True when a stored entry has outlived the paste window. */
export const expired = (at: number, now = Date.now()): boolean => now - at >= CLIPBOARD_TTL_MS

/**
 * A clipboard kept in localStorage, shared by every editor on the page and by
 * other tabs, and kept across reloads until it expires.
 */
function storedValue<T>(storageKey: string, empty: T, valid: (v: unknown) => v is T) {
	const listeners = new Set<() => void>()
	let cached: { raw: string | null; value: T } = { raw: null, value: empty }
	let expiry: ReturnType<typeof setTimeout> | undefined

	const notify = (): void => listeners.forEach((l) => l())

	const read = (): T => {
		const raw = localStorage.getItem(storageKey)
		if (raw === cached.raw) return cached.value
		let value = empty
		try {
			const parsed = (raw ? JSON.parse(raw) : null) as Stored<unknown> | null
			if (parsed && typeof parsed.at === 'number' && !expired(parsed.at) && valid(parsed.value)) value = parsed.value
			else if (raw) localStorage.removeItem(storageKey)
		} catch {
			localStorage.removeItem(storageKey)
		}
		cached = { raw: localStorage.getItem(storageKey), value }
		return value
	}

	/** Clear the clipboard for every listener when its paste window closes. */
	const scheduleExpiry = (): void => {
		clearTimeout(expiry)
		const raw = localStorage.getItem(storageKey)
		if (!raw) return
		try {
			const { at } = JSON.parse(raw) as Stored<unknown>
			expiry = setTimeout(notify, Math.max(0, at + CLIPBOARD_TTL_MS - Date.now()) + 50)
		} catch {
			// read() drops an unreadable entry.
		}
	}

	const subscribe = (listener: () => void): (() => void) => {
		listeners.add(listener)
		const onStorage = (): void => {
			scheduleExpiry()
			listener()
		}
		window.addEventListener('storage', onStorage)
		scheduleExpiry()
		return () => {
			listeners.delete(listener)
			window.removeEventListener('storage', onStorage)
		}
	}
	const write = (value: T | null): void => {
		if (value === null) localStorage.removeItem(storageKey)
		else localStorage.setItem(storageKey, JSON.stringify({ at: Date.now(), value } satisfies Stored<T>))
		scheduleExpiry()
		notify()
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
