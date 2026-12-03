import { useEffect, useState } from 'react'
import type { PanelConfig } from '../../shared/types'
import type { LiveState } from '../live'
import { LINK_LABEL, linkTone, panelAddress, subPanelLabel } from '../model'
import { PanelForm } from './PanelForm'
import { ImportDialog } from './ImportDialog'
import { KeyGrid } from './KeyGrid'
import { KeyDrawer } from './KeyDrawer'

interface PanelsPageProps {
	live: LiveState
	selectedId?: string
	onSelect: (id: string) => void
}

type Editing = { mode: 'new' } | { mode: 'edit'; panel: PanelConfig } | null

export function PanelsPage({ live, selectedId, onSelect }: PanelsPageProps) {
	const [editing, setEditing] = useState<Editing>(null)
	const [importing, setImporting] = useState(false)
	const [subPanel, setSubPanel] = useState(0)
	const [key, setKey] = useState<number | null>(null)

	const panel = live.panels.find((p) => p.id === selectedId) ?? live.panels[0]
	const status = panel ? live.status[panel.id] : undefined
	const seatLabel = (id: number): string =>
		live.settings?.raceControl.seats.find((p) => p.id === id)?.label ?? `Seat ${id}`

	useEffect(() => {
		setSubPanel(0)
		setKey(null)
	}, [panel?.id])

	const subPanels = status?.subPanels ?? [0]
	const rulesHere = panel ? live.rules.filter((r) => r.panelId === panel.id) : []
	const v = (name: string): string | undefined => (panel ? live.variables[`${panel.slug}:${name}`] : undefined)

	return (
		<main className="panels-page">
			<aside className="panel-list" aria-label="Panels">
				<div className="panel-list-head">
					<h1>Panels</h1>
					<button className="primary small" onClick={() => setEditing({ mode: 'new' })}>
						Add
					</button>
				</div>
				<ul>
					{live.panels.map((p) => {
						const s = live.status[p.id]
						return (
							<li key={p.id}>
								<button className={p.id === panel?.id ? 'selected' : ''} onClick={() => onSelect(p.id)}>
									<span className={`dot ${linkTone(s)}`} />
									<span className="panel-name">{p.name}</span>
									<span className="panel-host mono">
										{p.target.mode === 'raceControl' ? panelAddress(p, seatLabel) : s?.host || panelAddress(p, seatLabel)}
									</span>
								</button>
							</li>
						)
					})}
				</ul>
				<button className="ghost small import" onClick={() => setImporting(true)}>
					Import from Companion
				</button>
			</aside>

			{panel ? (
				<section className="panel-detail" aria-labelledby="panel-title">
					<header className="detail-head">
						<div>
							<h2 id="panel-title">{panel.name}</h2>
							<p className="mono dim">
								{[
									panel.target.mode === 'raceControl' && panelAddress(panel, seatLabel),
									panel.target.mode === 'raceControl' && v('session'),
									status?.host || (panel.target.mode === 'ip' && panelAddress(panel, seatLabel)),
									v('device_name'),
								]
									.filter(Boolean)
									.join(' · ')}
							</p>
						</div>
						<div className="chips">
							<span className={`chip ${linkTone(status)}`} title={status?.error || undefined}>
								{LINK_LABEL[status?.link ?? 'disabled']}
							</span>
							{panel.monitorKeys && status?.link === 'connected' && (
								<span className={`chip ${status.keys === 'connected' ? 'ok' : 'bad'}`}>
									{status.keys === 'connected' ? 'Keys live' : 'Keys offline'}
								</span>
							)}
							{v('health') && v('health') !== 'OK' && <span className="chip warn">{v('health')}</span>}
							<button className="small" onClick={() => setEditing({ mode: 'edit', panel })}>
								Edit
							</button>
						</div>
					</header>

					{subPanels.length > 1 && (
						<div className="tabs" role="tablist">
							{subPanels.map((s) => (
								<button
									key={s}
									role="tab"
									aria-selected={s === subPanel}
									className={s === subPanel ? 'active' : ''}
									onClick={() => {
										setSubPanel(s)
										setKey(null)
									}}
								>
									{subPanelLabel(s)}
								</button>
							))}
						</div>
					)}

					<div className="detail-body">
						<KeyGrid
							panel={panel}
							subPanel={subPanel}
							variables={live.variables}
							rules={rulesHere}
							selected={key}
							onSelect={setKey}
						/>
						{key !== null && (
							<KeyDrawer
								key={`${panel.id}:${subPanel}:${key}`}
								live={live}
								panel={panel}
								subPanel={subPanel}
								keyNumber={key}
								onClose={() => setKey(null)}
							/>
						)}
					</div>
				</section>
			) : (
				<section className="panel-detail empty">
					<p>No panels</p>
					<div className="row">
						<button className="primary" onClick={() => setEditing({ mode: 'new' })}>
							Add panel
						</button>
						<button className="ghost" onClick={() => setImporting(true)}>
							or import from Companion
						</button>
					</div>
				</section>
			)}

			{editing && (
				<PanelForm
					live={live}
					panel={editing.mode === 'edit' ? editing.panel : undefined}
					onClose={() => setEditing(null)}
					onSaved={(p) => onSelect(p.id)}
				/>
			)}
			{importing && <ImportDialog live={live} onClose={() => setImporting(false)} onAdded={onSelect} />}
		</main>
	)
}
