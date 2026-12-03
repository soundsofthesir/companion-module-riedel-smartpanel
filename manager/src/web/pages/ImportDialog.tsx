import { useEffect, useState } from 'react'
import { api, errorMessage, type ImportCandidate } from '../api'
import type { LiveState } from '../live'
import { slugFrom } from '../model'
import { Dialog } from '../components/Dialog'
import { NEW_PANEL } from './PanelForm'

interface ImportDialogProps {
	live: LiveState
	onClose: () => void
	onAdded: (id: string) => void
}

export function ImportDialog({ live, onClose, onAdded }: ImportDialogProps) {
	const [candidates, setCandidates] = useState<ImportCandidate[] | null>(null)
	const [chosen, setChosen] = useState<Set<string>>(new Set())
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)

	const known = new Set(live.panels.flatMap((p) => (p.target.mode === 'ip' ? [p.target.host] : [])))

	useEffect(() => {
		api
			.companionPanels()
			.then((list) => {
				setCandidates(list)
				setChosen(new Set(list.filter((c) => !known.has(c.host)).map((c) => c.label)))
			})
			.catch((err) => setError(errorMessage(err)))
		// Load once when the dialog opens.
	}, [])

	const toggle = (label: string): void =>
		setChosen((s) => {
			const next = new Set(s)
			if (next.has(label)) next.delete(label)
			else next.add(label)
			return next
		})

	const add = async (): Promise<void> => {
		setBusy(true)
		setError('')
		const used = new Set(live.panels.map((p) => p.slug))
		let lastId = ''
		try {
			for (const c of candidates ?? []) {
				if (!chosen.has(c.label)) continue
				let slug = slugFrom(c.label) || 'panel'
				for (let n = 2; used.has(slug); n++) slug = `${slugFrom(c.label)}_${n}`
				used.add(slug)
				const created = await api.createPanel({
					...NEW_PANEL,
					name: c.label,
					slug,
					target: { mode: 'ip', host: c.host },
					port: c.port,
					// Imported panels start disconnected so nothing touches a live panel until switched on here.
					enabled: false,
					artist: c.artist,
				})
				lastId = created.id
			}
			if (lastId) onAdded(lastId)
			onClose()
		} catch (err) {
			setError(errorMessage(err))
		} finally {
			setBusy(false)
		}
	}

	return (
		<Dialog
			title="Import from Companion"
			onClose={onClose}
			footer={
				<>
					<span className="spacer" />
					<button className="ghost" onClick={onClose}>
						Cancel
					</button>
					<button className="primary" onClick={add} disabled={busy || chosen.size === 0}>
						Add {chosen.size}
					</button>
				</>
			}
		>
			{candidates === null && !error && <p className="dim">Reading Companion</p>}
			{candidates && (
				<ul className="import-list">
					{candidates.map((c) => (
						<li key={c.label}>
							<label>
								<input type="checkbox" checked={chosen.has(c.label)} onChange={() => toggle(c.label)} />
								<span>{c.label}</span>
								<span className="mono dim">{c.host}</span>
								{known.has(c.host) && <span className="chip off">Added</span>}
							</label>
						</li>
					))}
				</ul>
			)}
			{error && <p className="field-error">{error}</p>}
		</Dialog>
	)
}
