import { useId, useState, type DragEvent } from 'react'
import { ACTIONS, ACTION_GROUPS, SELF_PANEL, actionDef, defaultOptions, type OptionDef } from '../../shared/actions'
import type { ActionStep, ActionType, OptionValue, PanelConfig } from '../../shared/types'
import type { LiveState } from '../live'
import { keyCount, newId, subPanelLabel } from '../model'
import { VarInput } from '../components/VarInput'
import { KeyPicker } from '../components/KeyPicker'
import { copyActions, moveItem, pasteable, useActionClipboard } from '../clipboard'

interface ActionListProps {
	actions: ActionStep[]
	onChange: (actions: ActionStep[]) => void
	live: LiveState
	panel: PanelConfig
	/** The attached panel the rule's key is on; new actions aim at it. */
	subPanel: number
	/** The rule's own key, which `$(event:key)` stands for. */
	firedKey: number
	variables: string[]
}

/** One list of actions that run in order, with copy, cut, paste and drag to reorder. */
export function ActionList({ actions, onChange, live, panel, subPanel, firedKey, variables }: ActionListProps) {
	const optionsFor = (type: ActionType): Record<string, OptionValue> => {
		const options = defaultOptions(type)
		return 'subPanel' in options ? { ...options, subPanel } : options
	}

	const setAction = (id: string, next: ActionStep): void => onChange(actions.map((a) => (a.id === id ? next : a)))
	const move = (from: number, to: number): void => onChange(moveItem(actions, from, to))
	const removeAction = (id: string): void => onChange(actions.filter((a) => a.id !== id))
	const clipboard = useActionClipboard()
	const paste = (): void => onChange([...actions, ...pasteable(clipboard)])

	/** Drag by the step number; `dropAt` is the gap the dragged action will land in. */
	const [drag, setDrag] = useState<{ from: number; dropAt: number } | null>(null)
	const onDragOver = (e: DragEvent<HTMLLIElement>, index: number): void => {
		if (!drag) return
		e.preventDefault()
		const box = e.currentTarget.getBoundingClientRect()
		const dropAt = e.clientY < box.top + box.height / 2 ? index : index + 1
		if (dropAt !== drag.dropAt) setDrag({ ...drag, dropAt })
	}
	const onDrop = (): void => {
		if (drag) move(drag.from, drag.dropAt > drag.from ? drag.dropAt - 1 : drag.dropAt)
		setDrag(null)
	}

	return (
		<>
			<ol className="actions">
				{actions.map((step, i) => (
					<li
						key={step.id}
						className={`action ${drag?.from === i ? 'dragging' : ''} ${
							drag && drag.dropAt === i
								? 'drop-before'
								: drag && drag.dropAt === i + 1 && i === actions.length - 1
									? 'drop-after'
									: ''
						}`}
						draggable={drag?.from === i}
						onDragStart={(e) => {
							e.dataTransfer.effectAllowed = 'move'
							e.dataTransfer.setData('text/plain', step.id)
						}}
						onDragOver={(e) => onDragOver(e, i)}
						onDrop={onDrop}
						onDragEnd={() => setDrag(null)}
					>
						<div className="action-head">
							<span
								className="step mono handle"
								title="Drag to move"
								onPointerDown={() => setDrag({ from: i, dropAt: i })}
								onPointerUp={() => setDrag((d) => (d && d.from === i && d.dropAt === i ? null : d))}
							>
								{i + 1}
							</span>
							<select
								aria-label="Action"
								value={step.type}
								onChange={(e) => {
									const type = e.target.value as ActionType
									setAction(step.id, { ...step, type, options: optionsFor(type) })
								}}
							>
								{ACTION_GROUPS.map((group) => (
									<optgroup key={group} label={group}>
										{ACTIONS.filter((a) => a.group === group).map((a) => (
											<option key={a.type} value={a.type}>
												{a.label}
											</option>
										))}
									</optgroup>
								))}
							</select>
							<div className="action-tools">
								<button
									className="ghost icon"
									aria-label="Copy action"
									title="Copy"
									onClick={() => copyActions([step])}
								>
									<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
										<rect
											x="5"
											y="5"
											width="8"
											height="8"
											rx="1.5"
											stroke="currentColor"
											strokeWidth="1.4"
											fill="none"
										/>
										<path d="M3 10.5V4a1 1 0 011-1h6.5" stroke="currentColor" strokeWidth="1.4" fill="none" />
									</svg>
								</button>
								<button
									className="ghost icon"
									aria-label="Cut action"
									title="Cut"
									onClick={() => {
										copyActions([step])
										removeAction(step.id)
									}}
								>
									<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
										<circle cx="4.5" cy="11.5" r="2" stroke="currentColor" strokeWidth="1.4" fill="none" />
										<circle cx="11.5" cy="11.5" r="2" stroke="currentColor" strokeWidth="1.4" fill="none" />
										<path d="M6 10L12 2M10 10L4 2" stroke="currentColor" strokeWidth="1.4" />
									</svg>
								</button>
								<button className="ghost icon" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}>
									<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
										<path d="M4 10l4-4 4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
									</svg>
								</button>
								<button
									className="ghost icon"
									aria-label="Move down"
									disabled={i === actions.length - 1}
									onClick={() => move(i, i + 1)}
								>
									<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
										<path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" fill="none" />
									</svg>
								</button>
								<button className="ghost icon" aria-label="Remove action" onClick={() => removeAction(step.id)}>
									<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
										<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
									</svg>
								</button>
							</div>
						</div>
						<div className="action-options">
							{visibleOptions(step).map((opt) => (
								<OptionField
									key={opt.id}
									opt={opt}
									value={step.options[opt.id] ?? opt.default}
									live={live}
									panel={panel}
									variables={variables}
									keyCount={keyCount(Number(step.options.subPanel ?? 0))}
									fired={
										Number(step.options.subPanel ?? 0) === subPanel
											? undefined
											: { key: firedKey, panel: subPanelLabel(Number(step.options.subPanel ?? 0)) }
									}
									onChange={(v) => setAction(step.id, { ...step, options: { ...step.options, [opt.id]: v } })}
								/>
							))}
						</div>
					</li>
				))}
			</ol>
			<div className="row tight">
				<button
					className="ghost small"
					onClick={() =>
						onChange([...actions, { id: newId(), type: 'key_toggle_mute', options: optionsFor('key_toggle_mute') }])
					}
				>
					Add action
				</button>
				{clipboard.length > 0 && (
					<button
						className="ghost small"
						onClick={paste}
						title={clipboard.map((a) => actionDef(a.type).label).join(', ')}
					>
						Paste {clipboard.length > 1 ? `${clipboard.length} actions` : actionDef(clipboard[0].type).label}
					</button>
				)}
				{actions.length > 1 && (
					<button className="ghost small" onClick={() => copyActions(actions)}>
						Copy all
					</button>
				)}
			</div>
		</>
	)
}

/** The step's fields, less any hidden by another option's value (e.g. the address fields under DHCP). */
function visibleOptions(step: ActionStep): OptionDef[] {
	const values = { ...defaultOptions(step.type), ...step.options }
	return actionDef(step.type).options.filter(
		(opt) => !opt.visibleWhen || values[opt.visibleWhen.id] === opt.visibleWhen.is,
	)
}

interface OptionFieldProps {
	opt: OptionDef
	value: OptionValue
	live: LiveState
	panel: PanelConfig
	variables: string[]
	keyCount: number
	/** Set when the action aims at a different attached panel from the rule's key. */
	fired?: { key: number; panel: string }
	onChange: (value: OptionValue) => void
}

function OptionField({ opt, value, live, panel, variables, keyCount, fired, onChange }: OptionFieldProps) {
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
				<input
					id={id}
					className="mono"
					type="number"
					value={Number(value)}
					onChange={(e) => onChange(Number(e.target.value))}
				/>
			)
			break
		case 'keys':
			input = (
				<KeyPicker
					id={id}
					value={String(value)}
					keyCount={keyCount}
					fired={fired}
					variables={variables}
					onChange={onChange}
				/>
			)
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
