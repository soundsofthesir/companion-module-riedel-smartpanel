import type { KeyRef, PanelConfig, PublicSettings, RaceControlScheme, Rule } from '../shared/types'

export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message)
	}
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(path, {
		method,
		headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	const data = (await res.json().catch(() => ({}))) as T & { error?: string }
	if (!res.ok) throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`)
	return data
}

export type PanelInput = Omit<PanelConfig, 'id'>
export type RuleInput = Omit<Rule, 'id'>
export type KeyRules = Array<Omit<Rule, 'id' | 'panelId' | 'subPanel' | 'key'>>
export type SettingsInput = Omit<PublicSettings, 'hasPassword' | 'raceControl'>

/** The editable settings, without the password flag or the seat table (which has its own page). */
export function settingsInput(s: PublicSettings): SettingsInput {
	return { companionUrl: s.companionUrl, companionWatch: s.companionWatch, rrcs: s.rrcs }
}

export interface ImportCandidate {
	label: string
	host: string
	port: number
	enabled: boolean
	monitorKeys: boolean
	readDisplays: boolean
	artist?: { node: number; port: number }
}

export const api = {
	session: () => request<{ required: boolean; authenticated: boolean }>('GET', '/api/session'),
	login: (password: string) => request('POST', '/api/login', { password }),
	logout: () => request('POST', '/api/logout'),
	createPanel: (p: PanelInput) => request<PanelConfig>('POST', '/api/panels', p),
	updatePanel: (id: string, p: PanelInput) => request<PanelConfig>('PUT', `/api/panels/${id}`, p),
	deletePanel: (id: string) => request('DELETE', `/api/panels/${id}`),
	rebootPanel: (id: string) => request('POST', `/api/panels/${id}/reboot`),
	createRule: (r: RuleInput) => request<Rule>('POST', '/api/rules', r),
	updateRule: (id: string, r: RuleInput) => request<Rule>('PUT', `/api/rules/${id}`, r),
	deleteRule: (id: string) => request('DELETE', `/api/rules/${id}`),
	runRule: (id: string) => request('POST', `/api/rules/${id}/run`),
	pasteKey: (body: { source: KeyRef; rules: KeyRules; targets: KeyRef[]; move: boolean }) =>
		request('POST', '/api/keys/paste', body),
	saveSettings: (s: SettingsInput) => request<PublicSettings>('PUT', '/api/settings', s),
	saveSeats: (scheme: RaceControlScheme) => request<RaceControlScheme>('PUT', '/api/seats', scheme),
	setPassword: (password: string) => request('PUT', '/api/settings/password', { password }),
	setCustom: (name: string, value: string) => request('PUT', `/api/custom/${encodeURIComponent(name)}`, { value }),
	deleteCustom: (name: string) => request('DELETE', `/api/custom/${encodeURIComponent(name)}`),
	companionPanels: () => request<ImportCandidate[]>('GET', '/api/companion/panels'),
	companionVariable: (ns: string, name: string) =>
		request<{ value: string | null }>('GET', `/api/companion/variable/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`),
}

export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}
