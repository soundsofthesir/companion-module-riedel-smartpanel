/**
 * The "Only if" builder's model. A rule still stores its condition as an
 * expression string (see server/expressions.ts); the builder reads simple
 * expressions into rows and writes rows back. Anything it cannot represent,
 * such as brackets or a mix of && and ||, stays as text.
 */
import { subPanelPrefix } from './keys.js'

export type ConditionOp = 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le' | 'on' | 'off'

export interface VariableRow {
	kind: 'variable'
	/** `namespace:name` */
	variable: string
	op: ConditionOp
	value: string
}

export type KeyCondition = 'held' | 'not_held' | 'up' | 'down' | 'centre'

/** A key's button or lever position, read from the variables its panel publishes. */
export interface KeyRow {
	kind: 'key'
	/** The panel's variable id. */
	panel: string
	subPanel: number
	key: number
	state: KeyCondition
}

export type ConditionRow = VariableRow | KeyRow

export interface ConditionModel {
	match: 'all' | 'any'
	rows: ConditionRow[]
}

export const CONDITION_OPS: Array<{ id: ConditionOp; label: string }> = [
	{ id: 'eq', label: 'is' },
	{ id: 'ne', label: 'is not' },
	{ id: 'gt', label: 'is more than' },
	{ id: 'lt', label: 'is less than' },
	{ id: 'ge', label: 'is at least' },
	{ id: 'le', label: 'is at most' },
	{ id: 'on', label: 'is on' },
	{ id: 'off', label: 'is off' },
]

export const KEY_CONDITIONS: Array<{ id: KeyCondition; label: string }> = [
	{ id: 'down', label: 'lever down' },
	{ id: 'up', label: 'lever up' },
	{ id: 'centre', label: 'lever centred' },
	{ id: 'held', label: 'held' },
	{ id: 'not_held', label: 'not held' },
]

/** Variable, comparison and value each key condition is written as. */
const KEY_TESTS: Record<KeyCondition, { field: 'button' | 'lever'; op: ConditionOp; value: string }> = {
	held: { field: 'button', op: 'eq', value: 'Pressed' },
	not_held: { field: 'button', op: 'ne', value: 'Pressed' },
	up: { field: 'lever', op: 'eq', value: 'Up' },
	down: { field: 'lever', op: 'eq', value: 'Down' },
	centre: { field: 'lever', op: 'eq', value: 'Centre' },
}

const SYMBOL: Record<string, string> = { eq: '==', ne: '!=', gt: '>', lt: '<', ge: '>=', le: '<=' }
const FROM_SYMBOL: Record<string, ConditionOp> = { '==': 'eq', '!=': 'ne', '>': 'gt', '<': 'lt', '>=': 'ge', '<=': 'le' }

export const takesValue = (op: ConditionOp): boolean => op !== 'on' && op !== 'off'

const ONE_REFERENCE = /^\$\([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+\)$/
const KEY_VARIABLE = /^([A-Za-z0-9_.-]+):(?:p(\d)_)?key_(\d+)_(button|lever)$/

/** A value as the expression language reads it: numbers, true/false and references bare, text quoted. */
function valueText(value: string): string {
	const v = value.trim()
	if (/^-?\d+(\.\d+)?$/.test(v) || v === 'true' || v === 'false' || ONE_REFERENCE.test(v)) return v
	return `"${value.replace(/"/g, "'")}"`
}

export const keyVariable = (row: Pick<KeyRow, 'panel' | 'subPanel' | 'key'>, field: 'button' | 'lever'): string =>
	`${row.panel}:${subPanelPrefix(row.subPanel)}key_${row.key}_${field}`

function asVariableRow(row: ConditionRow): VariableRow {
	if (row.kind === 'variable') return row
	const test = KEY_TESTS[row.state]
	return { kind: 'variable', variable: keyVariable(row, test.field), op: test.op, value: test.value }
}

/** A variable row that tests a key's button or lever, as a key row. */
function asKeyRow(row: VariableRow): ConditionRow {
	const m = KEY_VARIABLE.exec(row.variable)
	if (!m) return row
	const [, panel, sub, key, field] = m
	const state = (Object.keys(KEY_TESTS) as KeyCondition[]).find((id) => {
		const t = KEY_TESTS[id]
		return t.field === field && t.op === row.op && t.value === row.value
	})
	return state ? { kind: 'key', panel, subPanel: Number(sub ?? 0), key: Number(key), state } : row
}

export function writeCondition(model: ConditionModel): string {
	const parts = model.rows
		.map(asVariableRow)
		.filter((r) => r.variable.trim() !== '')
		.map((r) => {
			const ref = `$(${r.variable.trim()})`
			if (r.op === 'on') return ref
			if (r.op === 'off') return `!${ref}`
			return `${ref} ${SYMBOL[r.op]} ${valueText(r.value)}`
		})
	return parts.join(model.match === 'all' ? ' && ' : ' || ')
}

const ROW =
	/^\s*(!)?\s*\$\(([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+)\)\s*(?:(==|!=|>=|<=|>|<)\s*("[^"]*"|'[^']*'|\$\([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+\)|[^\s()&|!=<>"']+))?\s*$/

/** Rows for an expression, or null when it needs the text editor. */
export function readCondition(expression: string): ConditionModel | null {
	if (expression.trim() === '') return { match: 'all', rows: [] }
	const hasAnd = expression.includes('&&')
	const hasOr = expression.includes('||')
	if (hasAnd && hasOr) return null
	const rows: ConditionRow[] = []
	for (const part of expression.split(hasOr ? '||' : '&&')) {
		const m = ROW.exec(part)
		if (!m) return null
		const [, not, variable, symbol, raw] = m
		if (not && symbol) return null
		if (!symbol) {
			rows.push({ kind: 'variable', variable, op: not ? 'off' : 'on', value: '' })
			continue
		}
		const quoted = raw.startsWith('"') || raw.startsWith("'")
		rows.push(asKeyRow({ kind: 'variable', variable, op: FROM_SYMBOL[symbol], value: quoted ? raw.slice(1, -1) : raw }))
	}
	return { match: hasOr ? 'any' : 'all', rows }
}

/** Keys a condition reads, by panel variable id, so they can be watched. */
export function conditionKeys(expression: string): Array<Pick<KeyRow, 'panel' | 'subPanel' | 'key'>> {
	const out: Array<Pick<KeyRow, 'panel' | 'subPanel' | 'key'>> = []
	for (const m of expression.matchAll(/\$\(([A-Za-z0-9_.-]+:(?:p\d_)?key_\d+_(?:button|lever))\)/g)) {
		const k = KEY_VARIABLE.exec(m[1])
		if (k) out.push({ panel: k[1], subPanel: Number(k[2] ?? 0), key: Number(k[3]) })
	}
	return out
}
