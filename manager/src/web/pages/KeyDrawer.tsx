import { useState } from 'react'
import { TRIGGERS, type PanelConfig, type Trigger } from '../../shared/types'
import { defaultOptions } from '../../shared/actions'
import { formatKeySpec, parseKeySpec } from '../../shared/keys'
import { api, errorMessage } from '../api'
import type { LiveState } from '../live'
import { keyStateFrom, newId, subPanelLabel, subPanelPrefix } from '../model'
import { RuleEditor } from './RuleEditor'
import { copyKey, useKeyClipboard } from '../clipboard'

interface KeyDrawerProps {
	live: LiveState
	panel: PanelConfig
	subPanel: number
	keyNumber: number
	onClose: () => void
}

/** Everything about one key: whether it is watched, its live state and the rules it fires. */
export function KeyDrawer({ live, panel, subPanel, keyNumber, onClose }: KeyDrawerProps) {
	const [added, setAdded] = useState<string | null>(null)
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

	const here = { panelId: panel.id, subPanel, key: keyNumber }
	const clipboard = useKeyClipboard()
	const canPaste =
		clipboard !== null &&
		!(
			clipboard.source.panelId === panel.id &&
			clipboard.source.subPanel === subPanel &&
			clipboard.source.key === keyNumber
		)

	const copy = (move: boolean): void =>
		copyKey({
			source: here,
			label: `${panel.name} ${subPanel > 0 ? `${subPanelLabel(subPanel)} ` : ''}key ${keyNumber}`,
			rules: rules.map(({ id: _id, panelId: _p, subPanel: _s, key: _k, ...rest }) => rest),
			move,
		})

	const paste = async (): Promise<void> => {
		if (!clipboard) return
		setError('')
		try {
			await api.pasteKey({ source: clipboard.source, rules: clipboard.rules, targets: [here], move: clipboard.move })
			if (clipboard.move) copyKey(null)
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	const addRule = async (trigger: Trigger): Promise<void> => {
		setError('')
		try {
			const rule = await api.createRule({
				panelId: panel.id,
				subPanel,
				key: keyNumber,
				trigger,
				enabled: true,
				name: '',
				condition: '',
				steps: [[{ id: newId(), type: 'key_toggle_mute', options: { ...defaultOptions('key_toggle_mute'), subPanel } }]],
			})
			setAdded(rule.id)
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	const unused = TRIGGERS.filter((t) => !rules.some((r) => r.trigger === t.id))

	return (
		<aside className="drawer" aria-label={`Key ${keyNumber}`}>
			<header>
				<h3>
					Key {keyNumber}
					{subPanel > 0 && <span className="dim"> · {subPanelLabel(subPanel)}</span>}
				</h3>
				<div className="drawer-tools">
					<button className="ghost icon" aria-label="Copy key" title="Copy key" onClick={() => copy(false)}>
						<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
							<rect x="5" y="5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.4" fill="none" />
							<path d="M3 10.5V4a1 1 0 011-1h6.5" stroke="currentColor" strokeWidth="1.4" fill="none" />
						</svg>
					</button>
					<button
						className={`ghost icon ${clipboard?.move && !canPaste ? 'on' : ''}`}
						aria-label="Cut key"
						title="Cut key"
						onClick={() => copy(true)}
					>
						<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
							<circle cx="4.5" cy="11.5" r="2" stroke="currentColor" strokeWidth="1.4" fill="none" />
							<circle cx="11.5" cy="11.5" r="2" stroke="currentColor" strokeWidth="1.4" fill="none" />
							<path d="M6 10L12 2M10 10L4 2" stroke="currentColor" strokeWidth="1.4" />
						</svg>
					</button>
					<button className="ghost icon" aria-label="Close" onClick={onClose}>
						<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
							<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
						</svg>
					</button>
				</div>
			</header>

			{canPaste && (
				<button
					className="small paste-key"
					onClick={paste}
					title={rules.length > 0 ? 'Replaces the rules on this key' : undefined}
				>
					{clipboard.move ? 'Move' : 'Paste'} {clipboard.label} here
				</button>
			)}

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
					<RuleEditor key={rule.id} live={live} panel={panel} rule={rule} defaultOpen={rule.id === added} />
				))}
			</div>

			{unused.length > 0 && watched && (
				<div className="add-rule">
					<select
						aria-label="Add rule for"
						value=""
						onChange={(e) => e.target.value && addRule(e.target.value as Trigger)}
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

