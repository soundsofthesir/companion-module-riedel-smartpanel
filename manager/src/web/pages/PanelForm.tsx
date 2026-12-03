import { useState } from 'react'
import type { PanelConfig } from '../../shared/types'
import { api, errorMessage, type PanelInput } from '../api'
import type { LiveState } from '../live'
import { slugFrom } from '../model'
import { Dialog, Field } from '../components/Dialog'
import { useAutosave } from '../autosave'

interface PanelFormProps {
	live: LiveState
	panel?: PanelConfig
	onClose: () => void
	onSaved: (panel: PanelConfig) => void
}

export const NEW_PANEL: PanelInput = {
	name: '',
	slug: '',
	target: { mode: 'ip', host: '' },
	port: 80,
	enabled: true,
	monitorKeys: true,
	readDisplays: true,
	watchedKeys: { '0': '1-32', '1': '1-16', '2': '1-16', '3': '1-16', '4': '1-16' },
}

export function PanelForm({ live, panel, onClose, onSaved }: PanelFormProps) {
	const [form, setForm] = useState<PanelInput>(() => {
		if (!panel) return NEW_PANEL
		const { id: _id, ...input } = panel
		return input
	})
	const [slugTouched, setSlugTouched] = useState(Boolean(panel))
	const [error, setError] = useState('')
	const [confirmDelete, setConfirmDelete] = useState(false)
	const seats = live.settings?.raceControl.seats ?? []
	const ruleCount = panel ? live.rules.filter((r) => r.panelId === panel.id).length : 0

	const set = <K extends keyof PanelInput>(k: K, v: PanelInput[K]): void => setForm((f) => ({ ...f, [k]: v }))

	// An existing panel saves as it is edited; a new one is created by Add.
	// Compare with the live copy: the one the dialog opened with is stale after the first save.
	const current = (panel && live.panels.find((p) => p.id === panel.id)) ?? panel
	const { id: _id, ...savedInput } = current ?? { id: '', ...NEW_PANEL }
	const autosave = useAutosave(form, savedInput, (input: PanelInput) => api.updatePanel(panel!.id, input), {
		enabled: Boolean(panel && form.name),
		delayMs: 800,
	})

	const add = async (): Promise<void> => {
		setError('')
		try {
			onSaved(await api.createPanel(form))
			onClose()
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	const remove = async (): Promise<void> => {
		if (!panel) return
		try {
			await api.deletePanel(panel.id)
			onClose()
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	return (
		<Dialog
			title={panel ? `Edit ${panel.name}` : 'Add panel'}
			onClose={onClose}
			footer={
				<>
					{panel &&
						(confirmDelete ? (
							<button className="danger" onClick={remove}>
								Delete panel{ruleCount > 0 && ` and ${ruleCount} rule${ruleCount === 1 ? '' : 's'}`}
							</button>
						) : (
							<button className="ghost danger-text" onClick={() => setConfirmDelete(true)}>
								Delete
							</button>
						))}
					<span className="spacer" />
					{panel ? (
						<button className="primary" onClick={onClose}>
							Done
						</button>
					) : (
						<>
							<button className="ghost" onClick={onClose}>
								Cancel
							</button>
							<button className="primary" onClick={add} disabled={!form.name}>
								Add
							</button>
						</>
					)}
				</>
			}
		>
			<div className="form-grid">
				<Field label="Name" htmlFor="pf-name">
					<input
						id="pf-name"
						autoFocus
						value={form.name}
						onChange={(e) => {
							set('name', e.target.value)
							if (!slugTouched) set('slug', slugFrom(e.target.value))
						}}
					/>
				</Field>
				<Field label="Variable id" htmlFor="pf-slug">
					<input
						id="pf-slug"
						className="mono"
						value={form.slug}
						onChange={(e) => {
							setSlugTouched(true)
							set('slug', e.target.value)
						}}
					/>
				</Field>

				<Field label="Address" htmlFor="pf-mode">
					<select
						id="pf-mode"
						value={form.target.mode}
						onChange={(e) =>
							set(
								'target',
								e.target.value === 'ip'
									? { mode: 'ip', host: '' }
									: { mode: 'raceControl', seat: seats[0]?.id ?? 1 },
							)
						}
					>
						<option value="ip">Fixed IP</option>
						<option value="raceControl">Race control seat</option>
					</select>
				</Field>
				{form.target.mode === 'ip' ? (
					<Field label="IP" htmlFor="pf-host">
						<input
							id="pf-host"
							className="mono"
							value={form.target.host}
							onChange={(e) => set('target', { mode: 'ip', host: e.target.value })}
						/>
					</Field>
				) : (
					<Field label="Seat" htmlFor="pf-seat">
						<select
							id="pf-seat"
							value={form.target.seat}
							onChange={(e) => set('target', { mode: 'raceControl', seat: Number(e.target.value) })}
						>
							{seats.map((p) => (
								<option key={p.id} value={p.id}>
									{p.label}
								</option>
							))}
						</select>
					</Field>
				)}

				<Field label="Port" htmlFor="pf-port">
					<input
						id="pf-port"
						className="mono"
						type="number"
						value={form.port}
						onChange={(e) => set('port', Number(e.target.value))}
					/>
				</Field>
				<Field label="Artist node / port" htmlFor="pf-artist-node">
					<div className="row tight">
						<input
							id="pf-artist-node"
							className="mono"
							type="number"
							placeholder="Node"
							value={form.artist?.node || ''}
							onChange={(e) => set('artist', { node: Number(e.target.value), port: form.artist?.port ?? 0 })}
						/>
						<input
							className="mono"
							type="number"
							aria-label="Artist port"
							placeholder="Port"
							value={form.artist?.port || ''}
							onChange={(e) => set('artist', { node: form.artist?.node ?? 0, port: Number(e.target.value) })}
						/>
					</div>
				</Field>
			</div>

			<div className="checks">
				<label>
					<input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
					Connected
				</label>
				<label>
					<input type="checkbox" checked={form.monitorKeys} onChange={(e) => set('monitorKeys', e.target.checked)} />
					Key events
				</label>
				<label>
					<input
						type="checkbox"
						checked={form.readDisplays}
						disabled={!form.monitorKeys}
						onChange={(e) => set('readDisplays', e.target.checked)}
					/>
					Mute and volume
				</label>
			</div>
			{(error || autosave.error) && <p className="field-error">{error || autosave.error}</p>}
		</Dialog>
	)
}
