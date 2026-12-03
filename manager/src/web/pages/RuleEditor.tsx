import { useEffect, useMemo, useState } from 'react'
import { actionDef } from '../../shared/actions'
import { TRIGGERS, type PanelConfig, type Rule } from '../../shared/types'
import { api, errorMessage } from '../api'
import type { LiveState } from '../live'
import { subPanelLabel, subPanelPrefix } from '../model'
import { keysOn } from '../../shared/keys'
import { ConditionEditor } from '../components/ConditionEditor'
import { ActionList } from './ActionList'
import { useAutosave } from '../autosave'

interface RuleEditorProps {
	live: LiveState
	panel: PanelConfig
	rule: Rule
	/** Open for editing straight away, e.g. a rule that was just added. */
	defaultOpen?: boolean
}

const triggerLabel = (id: string): string => TRIGGERS.find((t) => t.id === id)?.label ?? id

export function RuleEditor({ live, panel, rule, defaultOpen = false }: RuleEditorProps) {
	const [form, setForm] = useState<Rule>(rule)
	const [open, setOpen] = useState(defaultOpen)
	// The new rule can arrive over the live socket before the create call returns.
	useEffect(() => {
		if (defaultOpen) setOpen(true)
	}, [defaultOpen])
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)
	const variables = useMemo(() => Object.keys(live.variables).sort(), [live.variables])
	const keyTargets = useMemo(
		() =>
			// This panel first, named by its parts alone; other panels by name.
			[panel, ...live.panels.filter((p) => p.id !== panel.id)].flatMap((p) =>
				(live.status[p.id]?.subPanels ?? [0]).map((sub) => ({
					slug: p.slug,
					subPanel: sub,
					label: p.id === panel.id ? subPanelLabel(sub) : sub === 0 ? p.name : `${p.name} ${subPanelLabel(sub)}`,
					keys: keysOn(sub),
				})),
			),
		[panel, live.panels, live.status],
	)
	const autosave = useAutosave(form, rule, ({ id, ...input }: Rule) => api.updateRule(id, input))

	// Take changes made elsewhere (another browser, a key paste) unless edits here are waiting.
	useEffect(() => {
		if (!autosave.pending) setForm(rule)
	}, [JSON.stringify(rule)])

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

	const summary =
		form.steps.map((actions) => actions.map((a) => actionDef(a.type).label).join(', ') || 'Nothing').join(' / ') ||
		'No actions'
	/** The step the next press runs, published by the server for rules with more than one step. */
	const position = live.variables[`${panel.slug}:${subPanelPrefix(form.subPanel)}key_${form.key}_${form.trigger}_step`]
	const nextStep = position ? (Number(position) - 1) % form.steps.length : 0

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
							<label htmlFor={`rn-${rule.id}`}>Name</label>
							<input
								id={`rn-${rule.id}`}
								value={form.name}
								placeholder={summary}
								onChange={(e) => setForm({ ...form, name: e.target.value })}
							/>
						</div>
						<div className="field">
							<label>Only if</label>
							<ConditionEditor
								value={form.condition}
								variables={variables}
								values={live.variables}
								keyTargets={keyTargets}
								defaultKey={{ panel: panel.slug, subPanel: form.subPanel, key: 1 }}
								onChange={(condition) => setForm((f) => ({ ...f, condition }))}
							/>
						</div>
					</div>

					{form.steps.map((actions, n) => (
						<section key={n} className={`rule-step ${form.steps.length > 1 && n === nextStep ? 'next' : ''}`}>
							{form.steps.length > 1 && (
								<header className="step-head">
									<h4>Step {n + 1}</h4>
									{n === nextStep && <span className="chip ok">Next</span>}
									<span className="spacer" />
									<button
										className="ghost icon small"
										aria-label={`Remove step ${n + 1}`}
										onClick={() => setForm((f) => ({ ...f, steps: f.steps.filter((_, i) => i !== n) }))}
									>
										<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden>
											<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
										</svg>
									</button>
								</header>
							)}
							<ActionList
								actions={actions}
								onChange={(next) => setForm((f) => ({ ...f, steps: f.steps.map((a, i) => (i === n ? next : a)) }))}
								live={live}
								panel={panel}
								subPanel={form.subPanel}
								firedKey={form.key}
								variables={variables}
							/>
						</section>
					))}
					<button className="ghost small add-step" onClick={() => setForm((f) => ({ ...f, steps: [...f.steps, []] }))}>
						Add step
					</button>

					{(error || autosave.error) && <p className="field-error">{error || autosave.error}</p>}
					<footer className="rule-foot">
						<label className="inline">
							<input
								type="checkbox"
								checked={form.enabled}
								onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
							/>
							On
						</label>
						<button
							className="ghost danger-text small"
							disabled={busy}
							onClick={() => run(() => api.deleteRule(rule.id))}
						>
							Delete
						</button>
						<span className="spacer" />
						<button
							className="small"
							disabled={busy || autosave.pending}
							onClick={() => run(() => api.runRule(rule.id))}
							title="Run these actions now"
						>
							Test
						</button>
					</footer>
				</div>
			)}
		</section>
	)
}
