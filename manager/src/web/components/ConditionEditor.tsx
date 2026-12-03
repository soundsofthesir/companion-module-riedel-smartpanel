import { useEffect, useId, useState } from 'react'
import {
	CONDITION_OPS,
	readCondition,
	takesValue,
	writeCondition,
	type ConditionModel,
	type ConditionOp,
	type ConditionRow,
	type KeyCondition,
	type KeyRow,
	type VariableRow,
	KEY_CONDITIONS,
} from '../../shared/condition'
import { keysOn } from '../../shared/keys'
import { EVENT_VARS, VarInput } from './VarInput'

interface ConditionEditorProps {
	value: string
	onChange: (value: string) => void
	/** Every known variable id, `namespace:name`. */
	variables: string[]
	/** Live values by variable id, shown as each value field's placeholder. */
	values: Record<string, string>
	/** Every panel and attached panel a key row can name. */
	keyTargets: KeyTarget[]
	/** Where a new key row starts. */
	defaultKey: Pick<KeyRow, 'panel' | 'subPanel' | 'key'>
}

export interface KeyTarget {
	slug: string
	subPanel: number
	label: string
	keys: number
}

const EMPTY_ROW: ConditionRow = { kind: 'variable', variable: '', op: 'eq', value: '' }

/**
 * "Only if" as rows: a key's button or lever, or a variable compared with a value. The rule still stores
 * an expression string; expressions the rows cannot show open as text.
 */
export function ConditionEditor({ value, onChange, variables, values, keyTargets, defaultKey }: ConditionEditorProps) {
	const listId = useId()
	const [model, setModel] = useState<ConditionModel>(() => readCondition(value) ?? { match: 'all', rows: [] })
	const [asText, setAsText] = useState(() => readCondition(value) === null)

	// Take the stored expression when it changes from outside the rows.
	useEffect(() => {
		if (value === writeCondition(model)) return
		const read = readCondition(value)
		if (read) setModel(read)
		else setAsText(true)
	}, [value])

	const update = (next: ConditionModel): void => {
		setModel(next)
		onChange(writeCondition(next))
	}
	const setRow = (n: number, patch: Partial<KeyRow> | Partial<VariableRow>): void =>
		update({ ...model, rows: model.rows.map((r, i) => (i === n ? ({ ...r, ...patch } as ConditionRow) : r)) })

	if (asText) {
		const readable = readCondition(value) !== null
		return (
			<div className="condition">
				<VarInput value={value} variables={variables} placeholder="$(ns:name) == true" onChange={onChange} />
				<div className="condition-tools">
					<button
						className="ghost small"
						disabled={!readable}
						title={readable ? undefined : 'Brackets and mixed && and || only work as text'}
						onClick={() => {
							const read = readCondition(value)
							if (!read) return
							setModel(read)
							setAsText(false)
						}}
					>
						Edit as rows
					</button>
				</div>
			</div>
		)
	}

	const keyRow = (row: KeyRow, n: number) => {
		const target = keyTargets.find((t) => t.slug === row.panel && t.subPanel === row.subPanel)
		const count = target?.keys ?? keysOn(row.subPanel)
		return (
			<div key={n} className="condition-row key-row">
				<select
					aria-label="Panel"
					value={`${row.panel}|${row.subPanel}`}
					onChange={(e) => {
						const [panel, sub] = e.target.value.split('|')
						setRow(n, { panel, subPanel: Number(sub), key: Math.min(row.key, keysOn(Number(sub))) })
					}}
				>
					{!target && <option value={`${row.panel}|${row.subPanel}`}>{row.panel}</option>}
					{keyTargets.map((t) => (
						<option key={`${t.slug}|${t.subPanel}`} value={`${t.slug}|${t.subPanel}`}>
							{t.label}
						</option>
					))}
				</select>
				<select aria-label="Key" value={row.key} onChange={(e) => setRow(n, { key: Number(e.target.value) })}>
					{Array.from({ length: Math.max(count, row.key) }, (_, i) => i + 1).map((k) => (
						<option key={k} value={k}>
							Key {k}
						</option>
					))}
				</select>
				<select
					aria-label="State"
					value={row.state}
					onChange={(e) => setRow(n, { state: e.target.value as KeyCondition })}
				>
					{KEY_CONDITIONS.map((c) => (
						<option key={c.id} value={c.id}>
							{c.label}
						</option>
					))}
				</select>
				{removeButton(n)}
			</div>
		)
	}

	const variableRow = (row: VariableRow, n: number) => (
		<div key={n} className="condition-row">
			<input
				className="mono"
				list={listId}
				aria-label="Variable"
				placeholder="Variable"
				title={row.variable || undefined}
				spellCheck={false}
				autoComplete="off"
				value={row.variable}
				onChange={(e) => setRow(n, { variable: e.target.value.replace(/^\$\(|\)$/g, '') })}
			/>
			<select aria-label="Comparison" value={row.op} onChange={(e) => setRow(n, { op: e.target.value as ConditionOp })}>
				{CONDITION_OPS.map((op) => (
					<option key={op.id} value={op.id}>
						{op.label}
					</option>
				))}
			</select>
			{takesValue(row.op) ? (
				<VarInput
					value={row.value}
					variables={variables}
					mono={false}
					label="Value"
					placeholder={values[row.variable] || 'Value'}
					onChange={(v) => setRow(n, { value: v })}
				/>
			) : (
				<span />
			)}
			{removeButton(n)}
		</div>
	)

	const removeButton = (n: number) => (
		<button
			className="ghost icon small"
			aria-label="Remove condition"
			onClick={() => update({ ...model, rows: model.rows.filter((_, i) => i !== n) })}
		>
			<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden>
				<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
			</svg>
		</button>
	)

	const add = (row: ConditionRow): void => {
		const next = { ...model, rows: [...model.rows, row] }
		// A key row is complete as added, so save it straight away; an empty variable row waits for a name.
		if (row.kind === 'key') update(next)
		else setModel(next)
	}

	return (
		<div className="condition">
			<datalist id={listId}>
				{[...EVENT_VARS, ...variables].map((v) => (
					<option key={v} value={v} />
				))}
			</datalist>
			{model.rows.length > 1 && (
				<select
					className="condition-match"
					aria-label="Match"
					value={model.match}
					onChange={(e) => update({ ...model, match: e.target.value as ConditionModel['match'] })}
				>
					<option value="all">All of these</option>
					<option value="any">Any of these</option>
				</select>
			)}
			{model.rows.map((row, n) => (row.kind === 'key' ? keyRow(row, n) : variableRow(row, n)))}
			<div className="condition-tools">
				<button className="ghost small" onClick={() => add({ kind: 'key', ...defaultKey, state: 'down' })}>
					Add key or lever
				</button>
				<button className="ghost small" onClick={() => add(EMPTY_ROW)}>
					Add variable
				</button>
				{model.rows.length > 0 && (
					<button className="ghost small" onClick={() => setAsText(true)}>
						Edit as text
					</button>
				)}
			</div>
		</div>
	)
}
