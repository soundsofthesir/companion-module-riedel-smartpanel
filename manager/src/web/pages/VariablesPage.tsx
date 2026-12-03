import { useEffect, useMemo, useState } from 'react'
import { api, errorMessage } from '../api'
import type { LiveState } from '../live'

const COMPANION_POLL_MS = 2000

/** Every live variable, like Companion's variables page, plus custom and watched Companion variables. */
export function VariablesPage({ live }: { live: LiveState }) {
	const [query, setQuery] = useState('')
	const [namespace, setNamespace] = useState('')
	const [copied, setCopied] = useState('')
	const [newName, setNewName] = useState('')
	const [newValue, setNewValue] = useState('')
	const [watch, setWatch] = useState('')
	const [error, setError] = useState('')
	const companion = useCompanionValues(live.settings?.companionWatch ?? [])

	const all = useMemo(() => ({ ...live.variables, ...companion }), [live.variables, companion])
	const names = useMemo(() => {
		const panels = live.panels.map((p) => p.slug)
		const found = [...new Set(Object.keys(all).map((id) => id.split(':')[0]))]
		// Panels in list order first, then the rest alphabetically.
		return [...panels.filter((p) => found.includes(p)), ...found.filter((n) => !panels.includes(n)).sort()]
	}, [all, live.panels])

	const q = query.trim().toLowerCase()
	const rows = Object.entries(all)
		.filter(([id, value]) => (!namespace || id.startsWith(`${namespace}:`)) && (!q || id.toLowerCase().includes(q) || value.toLowerCase().includes(q)))
		.sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))

	const copy = (id: string): void => {
		void navigator.clipboard?.writeText(`$(${id})`)
		setCopied(id)
		setTimeout(() => setCopied((c) => (c === id ? '' : c)), 1200)
	}

	const attempt = async (work: () => Promise<unknown>): Promise<void> => {
		setError('')
		try {
			await work()
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	const addWatch = (): Promise<void> =>
		attempt(async () => {
			if (!live.settings) return
			const { hasPassword: _, ...settings } = live.settings
			await api.saveSettings({ ...settings, companionWatch: [...new Set([...settings.companionWatch, watch.trim()])] })
			setWatch('')
		})

	const removeWatch = (id: string): Promise<void> =>
		attempt(async () => {
			if (!live.settings) return
			const { hasPassword: _, ...settings } = live.settings
			await api.saveSettings({ ...settings, companionWatch: settings.companionWatch.filter((w) => w !== id) })
		})

	return (
		<main className="page variables-page">
			<header className="page-head">
				<h1>Variables</h1>
				<input
					type="search"
					className="search"
					placeholder="Search"
					aria-label="Search variables"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>
			</header>

			<div className="filters" role="group" aria-label="Filter by namespace">
				<button className={namespace === '' ? 'active' : ''} onClick={() => setNamespace('')}>
					All
				</button>
				{names.map((n) => (
					<button key={n} className={namespace === n ? 'active' : ''} onClick={() => setNamespace(n)}>
						{n}
					</button>
				))}
			</div>

			<div className="var-layout">
				<table className="var-table">
					<thead>
						<tr>
							<th>Variable</th>
							<th>Value</th>
						</tr>
					</thead>
					<tbody>
						{rows.map(([id, value]) => {
							const watched = live.settings?.companionWatch.includes(id)
							return (
								<tr key={id}>
									<td>
										<button className="var-id mono" onClick={() => copy(id)} title="Copy">
											$({id})
										</button>
										{copied === id && <span className="copied">Copied</span>}
									</td>
									<td className="mono var-value">
										{value}
										{watched && (
											<button className="ghost icon small" aria-label={`Stop watching ${id}`} onClick={() => removeWatch(id)}>
												<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden>
													<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
												</svg>
											</button>
										)}
									</td>
								</tr>
							)
						})}
					</tbody>
				</table>

				<aside className="var-side">
					<section>
						<h2>Custom</h2>
						<ul className="custom-list">
							{Object.entries(live.variables)
								.filter(([id]) => id.startsWith('custom:'))
								.map(([id, value]) => (
									<CustomRow key={id} name={id.slice(7)} value={value} onError={setError} />
								))}
						</ul>
						<form
							className="row tight"
							onSubmit={(e) => {
								e.preventDefault()
								void attempt(async () => {
									await api.setCustom(newName.trim(), newValue)
									setNewName('')
									setNewValue('')
								})
							}}
						>
							<input className="mono" placeholder="name" aria-label="New variable name" value={newName} onChange={(e) => setNewName(e.target.value)} />
							<input className="mono" placeholder="value" aria-label="New variable value" value={newValue} onChange={(e) => setNewValue(e.target.value)} />
							<button className="small" disabled={!newName.trim()}>
								Add
							</button>
						</form>
					</section>

					<section>
						<h2>From Companion</h2>
						<form
							className="row tight"
							onSubmit={(e) => {
								e.preventDefault()
								void addWatch()
							}}
						>
							<input
								className="mono"
								placeholder="connection:variable"
								aria-label="Companion variable to watch"
								value={watch}
								onChange={(e) => setWatch(e.target.value)}
							/>
							<button className="small" disabled={!/^[\w.-]+:[\w.-]+$/.test(watch.trim())}>
								Watch
							</button>
						</form>
					</section>
					{error && <p className="field-error">{error}</p>}
				</aside>
			</div>
		</main>
	)
}

function CustomRow({ name, value, onError }: { name: string; value: string; onError: (e: string) => void }) {
	const [draft, setDraft] = useState(value)
	useEffect(() => setDraft(value), [value])
	const save = (): void => {
		if (draft !== value) api.setCustom(name, draft).catch((err) => onError(errorMessage(err)))
	}
	return (
		<li>
			<span className="mono">{name}</span>
			<input
				className="mono"
				aria-label={`Value of ${name}`}
				value={draft}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={save}
				onKeyDown={(e) => e.key === 'Enter' && save()}
			/>
			<button
				className="ghost icon small"
				aria-label={`Delete ${name}`}
				onClick={() => api.deleteCustom(name).catch((err) => onError(errorMessage(err)))}
			>
				<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden>
					<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
				</svg>
			</button>
		</li>
	)
}

/** Poll the watched Companion variables. Companion's API has no push, so this is the live view. */
function useCompanionValues(watch: string[]): Record<string, string> {
	const [values, setValues] = useState<Record<string, string>>({})
	const key = watch.join('|')
	useEffect(() => {
		if (watch.length === 0) {
			setValues({})
			return
		}
		let stopped = false
		const poll = async (): Promise<void> => {
			const entries = await Promise.all(
				watch.map(async (id) => {
					const [ns, name] = id.split(':')
					const { value } = await api.companionVariable(ns, name).catch(() => ({ value: null }))
					return [id, value ?? ''] as const
				}),
			)
			if (!stopped) setValues(Object.fromEntries(entries))
		}
		void poll()
		const timer = window.setInterval(poll, COMPANION_POLL_MS)
		return () => {
			stopped = true
			window.clearInterval(timer)
		}
		// `key` stands in for the array contents.
	}, [key])
	return values
}
