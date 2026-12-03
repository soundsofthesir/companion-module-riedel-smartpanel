import { useEffect, useReducer } from 'react'
import type { LiveMessage, LogEntry, PanelConfig, PanelStatus, PublicSettings, Rule } from '../shared/types'

export interface LiveState {
	online: boolean
	ready: boolean
	panels: PanelConfig[]
	rules: Rule[]
	status: Record<string, PanelStatus>
	variables: Record<string, string>
	log: LogEntry[]
	settings: PublicSettings | null
}

const LOG_KEEP = 500
const RETRY_MS = 2000

const initial: LiveState = {
	online: false,
	ready: false,
	panels: [],
	rules: [],
	status: {},
	variables: {},
	log: [],
	settings: null,
}

type Action = LiveMessage | { type: 'online'; online: boolean }

function reduce(state: LiveState, msg: Action): LiveState {
	switch (msg.type) {
		case 'online':
			return { ...state, online: msg.online }
		case 'snapshot':
			return {
				online: true,
				ready: true,
				panels: msg.panels,
				rules: msg.rules,
				status: Object.fromEntries(msg.status.map((s) => [s.id, s])),
				variables: msg.variables,
				log: msg.log,
				settings: msg.settings,
			}
		case 'config':
			return { ...state, panels: msg.panels, rules: msg.rules, settings: msg.settings }
		case 'status':
			return { ...state, status: { ...state.status, [msg.status.id]: msg.status } }
		case 'variables': {
			const variables = { ...state.variables }
			for (const [id, value] of Object.entries(msg.changes)) {
				if (value === null) delete variables[id]
				else variables[id] = value
			}
			return { ...state, variables }
		}
		case 'log':
			return { ...state, log: [...state.log.slice(-(LOG_KEEP - 1)), msg.entry] }
	}
}

/** Live state from the server. Reconnects on its own and starts from a fresh snapshot each time. */
export function useLive(enabled: boolean, onUnauthorised: () => void): LiveState {
	const [state, dispatch] = useReducer(reduce, initial)

	useEffect(() => {
		if (!enabled) return
		let ws: WebSocket | null = null
		let retry: number | undefined
		let closed = false
		const connect = (): void => {
			const proto = location.protocol === 'https:' ? 'wss' : 'ws'
			ws = new WebSocket(`${proto}://${location.host}/live`)
			let opened = false
			ws.onopen = () => {
				opened = true
			}
			ws.onmessage = (e) => dispatch(JSON.parse(String(e.data)) as LiveMessage)
			ws.onclose = () => {
				dispatch({ type: 'online', online: false })
				if (closed) return
				// A refused upgrade never opens; that is how an expired login shows up.
				if (!opened) {
					fetch('/api/session')
						.then((r) => r.json())
						.then((s: { authenticated: boolean }) => {
							if (!s.authenticated) onUnauthorised()
						})
						.catch(() => undefined)
				}
				retry = window.setTimeout(connect, RETRY_MS)
			}
		}
		connect()
		return () => {
			closed = true
			window.clearTimeout(retry)
			ws?.close()
		}
	}, [enabled, onUnauthorised])

	return state
}
