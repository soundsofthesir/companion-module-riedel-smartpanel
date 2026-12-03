import { useEffect, useId, useState } from 'react'
import {
	CONDITION_OPS,
	readCondition,
	takesValue,
	writeCondition,
	type ConditionModel,
	type ConditionOp,
	type ConditionRow,
} from '../../shared/condition'
import { EVENT_VARS, VarInput } from './VarInput'

interface ConditionEditorProps {
	value: string
	onChange: (value: string) => void
	/** Every known variable id, `namespace:name`. */
	variables: string[]
	/** Live values by variable id, shown as each value field's placeholder. */
	values: Record<string, string>
}

const EMPTY_ROW: ConditionRow = { variable: '', op: 'eq', value: '' }

/**
 * "Only if" as rows of variable, comparison and value. The rule still stores
 * an expression string; expressions the rows cannot show open as text.
 */
export function ConditionEditor({ value, onChange, variables, values }: ConditionEditorProps) {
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
	const setRow = (n: number, patch: Partial<ConditionRow>): void =>
		update({ ...model, rows: model.rows.map((r, i) => (i === n ? { ...r, ...patch } : r)) })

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
			{model.rows.map((row, n) => (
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
					<select
						aria-label="Comparison"
						value={row.op}
						onChange={(e) => setRow(n, { op: e.target.value as ConditionOp })}
					>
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
					<button
						className="ghost icon small"
						aria-label="Remove condition"
						onClick={() => update({ ...model, rows: model.rows.filter((_, i) => i !== n) })}
					>
						<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden>
							<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
						</svg>
					</button>
				</div>
			))}
			<div className="condition-tools">
				<button className="ghost small" onClick={() => setModel({ ...model, rows: [...model.rows, EMPTY_ROW] })}>
					Add condition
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
