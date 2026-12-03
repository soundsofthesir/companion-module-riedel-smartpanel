/**
 * The "Only if" builder's model. A rule still stores its condition as an
 * expression string (see server/expressions.ts); the builder reads simple
 * expressions into rows and writes rows back. Anything it cannot represent,
 * such as brackets or a mix of && and ||, stays as text.
 */

export type ConditionOp = 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le' | 'on' | 'off'

export interface ConditionRow {
	/** `namespace:name` */
	variable: string
	op: ConditionOp
	value: string
}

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

const SYMBOL: Record<string, string> = { eq: '==', ne: '!=', gt: '>', lt: '<', ge: '>=', le: '<=' }
const FROM_SYMBOL: Record<string, ConditionOp> = { '==': 'eq', '!=': 'ne', '>': 'gt', '<': 'lt', '>=': 'ge', '<=': 'le' }

export const takesValue = (op: ConditionOp): boolean => op !== 'on' && op !== 'off'

const ONE_REFERENCE = /^\$\([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+\)$/

/** A value as the expression language reads it: numbers, true/false and references bare, text quoted. */
function valueText(value: string): string {
	const v = value.trim()
	if (/^-?\d+(\.\d+)?$/.test(v) || v === 'true' || v === 'false' || ONE_REFERENCE.test(v)) return v
	return `"${value.replace(/"/g, "'")}"`
}

export function writeCondition(model: ConditionModel): string {
	const parts = model.rows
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
			rows.push({ variable, op: not ? 'off' : 'on', value: '' })
			continue
		}
		const quoted = raw.startsWith('"') || raw.startsWith("'")
		rows.push({ variable, op: FROM_SYMBOL[symbol], value: quoted ? raw.slice(1, -1) : raw })
	}
	return { match: hasOr ? 'any' : 'all', rows }
}
