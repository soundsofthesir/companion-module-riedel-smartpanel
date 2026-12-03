import { useState } from 'react'
import { TRIGGERS, type PanelConfig, type Rule, type Trigger } from '../../shared/types'
import { formatKeySpec, parseKeySpec } from '../../shared/keys'
import { api, errorMessage } from '../api'
import type { LiveState } from '../live'
import { keyStateFrom, subPanelLabel, subPanelPrefix } from '../model'
import { RuleEditor } from './RuleEditor'

interface KeyDrawerProps {
	live: LiveState
	panel: PanelConfig
	subPanel: number
	keyNumber: number
	onClose: () => void
}

/** Everything about one key: whether it is watched, its live state and the rules it fires. */
export function KeyDrawer({ live, panel, subPanel, keyNumber, onClose }: KeyDrawerProps) {
	const [adding, setAdding] = useState<Trigger | null>(null)
	const [error, setError] = useState('')
	const rules = live.rules.filter((r) => r.panelId === panel.id && r.subPanel === subPanel && r.key === keyNumber)
	const spec = panel.watchedKeys[String(subPanel)] ?? ''
	const watched = parseKeySpec(spec).includes(keyNumber)
	const s = keyStateFrom(live.variables, panel.slug, subPanel, keyNumber)
	const prefix = `${panel.slug}:${subPanelPrefix(subPanel)}key_${keyNumber}_`

	const setWatched = async (on: boolean): Promise<void> => {
		const keys = parseKeySpec(spec).filter((k) => k !== keyNumber)
		const next = formatKeySpec(on ? [...keys, keyNumber] : keys)
		const { id, ...rest } = panel
		try {
			await api.updatePanel(id, { ...rest, watchedKeys: { ...panel.watchedKeys, [String(subPanel)]: next } })
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	const states = [
		s.muted !== undefined && { label: 'Mute', value: s.muted ? 'Muted' : 'Open', tone: s.muted ? 'bad' : '' },
		s.volume !== undefined && { label: 'Volume', value: `${Math.round(s.volume * 100)}%`, tone: '' },
		s.lever && { label: 'Lever', value: s.lever, tone: '' },
		s.button && { label: 'Button', value: s.button, tone: '' },
	].filter(Boolean) as Array<{ label: string; value: string; tone: string }>

	const unused = TRIGGERS.filter((t) => !rules.some((r) => r.trigger === t.id))

	return (
		<aside className="drawer" aria-label={`Key ${keyNumber}`}>
			<header>
				<h3>
					Key {keyNumber}
					{subPanel > 0 && <span className="dim"> · {subPanelLabel(subPanel)}</span>}
				</h3>
				<button className="ghost icon" aria-label="Close" onClick={onClose}>
					<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
						<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
					</svg>
				</button>
			</header>

			<label className="switch-row">
				<input type="checkbox" checked={watched} onChange={(e) => setWatched(e.target.checked)} />
				Watched
			</label>

			{states.length > 0 && (
				<dl className="key-states" title={`${prefix}muted, ${prefix}volume, ...`}>
					{states.map((st) => (
						<div key={st.label}>
							<dt>{st.label}</dt>
							<dd className={`mono ${st.tone}`}>{st.value}</dd>
						</div>
					))}
				</dl>
			)}

			<div className="rules">
				{rules.map((rule) => (
					<RuleEditor key={rule.id} live={live} panel={panel} rule={rule} />
				))}
				{adding && (
					<RuleEditor
						live={live}
						panel={panel}
						draft={{ subPanel, key: keyNumber, trigger: adding }}
						onDone={() => setAdding(null)}
					/>
				)}
			</div>

			{!adding && unused.length > 0 && watched && (
				<div className="add-rule">
					<select
						aria-label="Add rule for"
						value=""
						onChange={(e) => e.target.value && setAdding(e.target.value as Trigger)}
					>
						<option value="">Add rule</option>
						{unused.map((t) => (
							<option key={t.id} value={t.id}>
								{t.label}
							</option>
						))}
					</select>
				</div>
			)}
			{error && <p className="field-error">{error}</p>}
		</aside>
	)
}

export type RuleDraft = Pick<Rule, 'subPanel' | 'key' | 'trigger'>
