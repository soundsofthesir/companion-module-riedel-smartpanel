import { useSyncExternalStore } from 'react'
import type { ActionStep } from '../shared/types'
import { newId } from './model'

/** Copied actions, shared by every rule editor and kept across reloads. */
const STORAGE_KEY = 'pm-action-clipboard'
const listeners = new Set<() => void>()
let cached: { raw: string | null; steps: ActionStep[] } = { raw: null, steps: [] }

function read(): ActionStep[] {
	const raw = localStorage.getItem(STORAGE_KEY)
	if (raw === cached.raw) return cached.steps
	let steps: ActionStep[] = []
	try {
		const parsed: unknown = raw ? JSON.parse(raw) : []
		if (Array.isArray(parsed)) steps = parsed as ActionStep[]
	} catch {
		localStorage.removeItem(STORAGE_KEY)
	}
	cached = { raw, steps }
	return steps
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener)
	window.addEventListener('storage', listener)
	return () => {
		listeners.delete(listener)
		window.removeEventListener('storage', listener)
	}
}

export function copyActions(steps: ActionStep[]): void {
	localStorage.setItem(STORAGE_KEY, JSON.stringify(steps))
	listeners.forEach((l) => l())
}

/** Copies of the clipboard with fresh ids, ready to insert. */
export const pasteable = (steps: ActionStep[]): ActionStep[] =>
	steps.map((s) => ({ ...s, id: newId(), options: { ...s.options } }))

export const useActionClipboard = (): ActionStep[] => useSyncExternalStore(subscribe, read)

/** Move the item at `from` so it lands at index `to` of the result. */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
	const next = [...items]
	const [item] = next.splice(from, 1)
	next.splice(to, 0, item)
	return next
}
