import { useEffect, useRef, useState } from 'react'
import { errorMessage } from './api'

export const AUTOSAVE_DELAY_MS = 600

interface AutosaveOptions {
	/** Skip saving, e.g. while a field is invalid. */
	enabled?: boolean
	delayMs?: number
}

interface Autosave {
	/** The last save's error, cleared by the next successful save. */
	error: string
	/** True while edits are waiting to be saved or a save is running. */
	pending: boolean
}

/**
 * Save `value` a moment after it stops changing. A pending save is sent at
 * once when the component unmounts, so closing a panel never loses an edit.
 * `saved` is the value as the server last sent it; edits equal to it are not
 * saved again.
 */
export function useAutosave<T>(value: T, saved: T, save: (value: T) => Promise<unknown>, options: AutosaveOptions = {}): Autosave {
	const { enabled = true, delayMs = AUTOSAVE_DELAY_MS } = options
	const [error, setError] = useState('')
	const [running, setRunning] = useState(false)
	const text = JSON.stringify(value)
	const lastSent = useRef(JSON.stringify(saved))
	const latest = useRef({ value, text, save, enabled })
	latest.current = { value, text, save, enabled }

	const flush = (): void => {
		const { value: v, text: t, save: s, enabled: on } = latest.current
		if (!on || t === lastSent.current) return
		lastSent.current = t
		setRunning(true)
		s(v)
			.then(() => setError(''))
			.catch((err: unknown) => {
				// Let the next edit (or the same value again) retry.
				lastSent.current = ''
				setError(errorMessage(err))
			})
			.finally(() => setRunning(false))
	}

	const savedText = JSON.stringify(saved)
	useEffect(() => {
		// The editor took the server's copy (or our save came back): nothing to send.
		if (text === savedText) lastSent.current = savedText
		if (!enabled || text === lastSent.current) return
		const timer = setTimeout(flush, delayMs)
		return () => clearTimeout(timer)
	}, [text, savedText, enabled, delayMs])

	// Send anything still waiting when the editor closes.
	useEffect(() => flush, [])

	return { error, pending: running || (enabled && text !== lastSent.current) }
}
