import { useId, useMemo, useState } from 'react'
import { ACTIONS, SELF_PANEL, actionDef, defaultOptions, type OptionDef } from '../../shared/actions'
import { TRIGGERS, type ActionStep, type ActionType, type OptionValue, type PanelConfig, type Rule } from '../../shared/types'
import { api, errorMessage, type RuleInput } from '../api'
import type { LiveState } from '../live'
import { keyCount, newId, subPanelLabel } from '../model'
import { VarInput } from '../components/VarInput'
import { KeyPicker } from '../components/KeyPicker'
import type { RuleDraft } from './KeyDrawer'

interface RuleEditorProps {
	live: LiveState
	panel: PanelConfig
	/** An existing rule, or a draft for a new one. */
	rule?: Rule
	draft?: RuleDraft
	onDone?: () => void
}

const triggerLabel = (id: string): string => TRIGGERS.find((t) => t.id === id)?.label ?? id

export function RuleEditor({ live, panel, rule, draft, onDone }: RuleEditorProps) {
	const initial: RuleInput = rule ?? {
		panelId: panel.id,
		subPanel: draft!.subPanel,
		key: draft!.key,
		trigger: draft!.trigger,
		enabled: true,
		name: '',
		condition: '',
		actions: [{ id: newId(), type: 'key_toggle_mute', options: { ...defaultOptions('key_toggle_mute'), subPanel: draft!.subPanel } }],
	}
	const [form, setForm] = useState<RuleInput>(initial)
	/** Defaults for a new action, aimed at the attached panel the rule's key is on. */
	const optionsFor = (type: ActionType): Record<string, OptionValue> => {
		const options = defaultOptions(type)
		return 'subPanel' in options ? { ...options, subPanel: form.subPanel } : options
	}
	const [open, setOpen] = useState(!rule)
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)
	const variables = useMemo(() => Object.keys(live.variables).sort(), [live.variables])
	const dirty = JSON.stringify(form) !== JSON.stringify(initial)

	const setAction = (id: string, next: ActionStep): void =>
		setForm((f) => ({ ...f, actions: f.actions.map((a) => (a.id === id ? next : a)) }))

	const move = (index: number, by: number): void =>
		setForm((f) => {
			const actions = [...f.actions]
			const [item] = actions.splice(index, 1)
			actions.splice(index + by, 0, item)
			return { ...f, actions }
		})

	const run = async (work: () => Promise<unknown>): Promise<void> => {
		setBusy(true)
		setError('')
		try {
			await work()
		} catch (err) {
			setError(errorMessage(err))
		} finally {
			setBusy(false)
		}
	}

	const save = (): Promise<void> =>
		run(async () => {
			if (rule) await api.updateRule(rule.id, form)
			else {
				await api.createRule(form)
				onDone?.()
			}
			setOpen(false)
		})

	const summary = form.actions.map((a) => actionDef(a.type).label).join(', ') || 'No actions'

	return (
		<section className={`rule ${open ? 'open' : ''} ${form.enabled ? '' : 'disabled'}`}>
			<button className="rule-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
				<span className="rule-trigger">{triggerLabel(form.trigger)}</span>
				<span className="rule-summary">{form.name || summary}</span>
				{!form.enabled && <span className="chip off">Off</span>}
			</button>

			{open && (
				<div className="rule-body">
					<div className="rule-fields">
						<div className="field">
							<label htmlFor={`rn-${rule?.id ?? 'new'}`}>Name</label>
							<input
								id={`rn-${rule?.id ?? 'new'}`}
								value={form.name}
								placeholder={summary}
								onChange={(e) => setForm({ ...form, name: e.target.value })}
							/>
						</div>
						<div className="field">
							<label htmlFor={`rc-${rule?.id ?? 'new'}`}>Only if</label>
							<VarInput
								id={`rc-${rule?.id ?? 'new'}`}
								value={form.condition}
								variables={variables}
								placeholder="$(ns:name) == true"
								onChange={(condition) => setForm({ ...form, condition })}
							/>
						</div>
					</div>

					<ol className="actions">
						{form.actions.map((step, i) => (
							<li key={step.id} className="action">
								<div className="action-head">
									<span className="step mono">{i + 1}</span>
									<select
										aria-label="Action"
										value={step.type}
										onChange={(e) => {
											const type = e.target.value as ActionType
											setAction(step.id, { ...step, type, options: optionsFor(type) })
										}}
									>
										{ACTIONS.map((a) => (
											<option key={a.type} value={a.type}>
												{a.label}
											</option>
										))}
									</select>
									<div className="action-tools">
										<button className="ghost icon" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
											<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
												<path d="M4 10l4-4 4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
											</svg>
										</button>
										<button
											className="ghost icon"
											aria-label="Move down"
											disabled={i === form.actions.length - 1}
											onClick={() => move(i, 1)}
										>
											<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
												<path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" fill="none" />
											</svg>
										</button>
										<button
											className="ghost icon"
											aria-label="Remove action"
											onClick={() => setForm({ ...form, actions: form.actions.filter((a) => a.id !== step.id) })}
										>
											<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
												<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
											</svg>
										</button>
									</div>
								</div>
								<div className="action-options">
									{actionDef(step.type).options.map((opt) => (
										<OptionField
											key={opt.id}
											opt={opt}
											value={step.options[opt.id] ?? opt.default}
											live={live}
											panel={panel}
											variables={variables}
											keyCount={keyCount(Number(step.options.subPanel ?? 0))}
											onChange={(v) => setAction(step.id, { ...step, options: { ...step.options, [opt.id]: v } })}
										/>
									))}
								</div>
							</li>
						))}
					</ol>
					<button
						className="ghost small"
						onClick={() =>
							setForm({
								...form,
								actions: [...form.actions, { id: newId(), type: 'key_toggle_mute', options: optionsFor('key_toggle_mute') }],
							})
						}
					>
						Add action
					</button>

					{error && <p className="field-error">{error}</p>}
					<footer className="rule-foot">
						<label className="inline">
							<input
								type="checkbox"
								checked={form.enabled}
								onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
							/>
							On
						</label>
						{rule && (
							<button className="ghost danger-text small" disabled={busy} onClick={() => run(() => api.deleteRule(rule.id))}>
								Delete
							</button>
						)}
						<span className="spacer" />
						{rule && !dirty && (
							<button className="small" disabled={busy} onClick={() => run(() => api.runRule(rule.id))} title="Run these actions now">
								Test
							</button>
						)}
						<button
							className="ghost small"
							onClick={() => {
								setForm(initial)
								if (rule) setOpen(false)
								else onDone?.()
							}}
						>
							Cancel
						</button>
						<button className="primary small" disabled={busy || (!!rule && !dirty)} onClick={save}>
							Save
						</button>
					</footer>
				</div>
			)}
		</section>
	)
}

interface OptionFieldProps {
	opt: OptionDef
	value: OptionValue
	live: LiveState
	panel: PanelConfig
	variables: string[]
	keyCount: number
	onChange: (value: OptionValue) => void
}

function OptionField({ opt, value, live, panel, variables, keyCount, onChange }: OptionFieldProps) {
	const id = useId()
	let input
	switch (opt.kind) {
		case 'select':
			input = (
				<select id={id} value={String(value)} onChange={(e) => onChange(e.target.value)}>
					{opt.choices?.map((c) => (
						<option key={c.id} value={c.id}>
							{c.label}
						</option>
					))}
				</select>
			)
			break
		case 'panel':
			input = (
				<select id={id} value={String(value)} onChange={(e) => onChange(e.target.value)}>
					<option value={SELF_PANEL}>This panel</option>
					{live.panels
						.filter((p) => p.id !== panel.id)
						.map((p) => (
							<option key={p.id} value={p.id}>
								{p.name}
							</option>
						))}
				</select>
			)
			break
		case 'subpanel':
			input = (
				<select id={id} value={String(value)} onChange={(e) => onChange(Number(e.target.value))}>
					{[0, 1, 2, 3, 4].map((s) => (
						<option key={s} value={s}>
							{subPanelLabel(s)}
						</option>
					))}
				</select>
			)
			break
		case 'number':
			input = (
				<input id={id} className="mono" type="number" value={Number(value)} onChange={(e) => onChange(Number(e.target.value))} />
			)
			break
		case 'keys':
			input = <KeyPicker id={id} value={String(value)} keyCount={keyCount} variables={variables} onChange={onChange} />
			break
		default:
			input = <VarInput id={id} value={String(value)} variables={variables} onChange={onChange} />
	}
	return (
		<div className={`field ${opt.kind === 'text' || opt.kind === 'keys' ? 'grow' : ''}`}>
			<label htmlFor={id}>{opt.label}</label>
			{input}
		</div>
	)
}
