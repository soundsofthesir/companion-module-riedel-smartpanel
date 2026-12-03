/**
 * Variable references and conditions, in Companion's syntax.
 *
 * `$(namespace:name)` is replaced by the variable's value. Conditions are a
 * small expression language: comparisons, `&&`, `||`, `!`, parentheses,
 * numbers and quoted strings. There is no eval: the expression is tokenised
 * and parsed here, so a rule can never run arbitrary code.
 */

const REFERENCE = /\$\(([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)\)/g

export interface VariableRef {
	namespace: string
	name: string
}

export type Lookup = (namespace: string, name: string) => Promise<string | undefined>

/** Every `$(ns:name)` in a string, in order, without duplicates. */
export function findReferences(text: string): VariableRef[] {
	const seen = new Set<string>()
	const out: VariableRef[] = []
	for (const match of text.matchAll(REFERENCE)) {
		const id = `${match[1]}:${match[2]}`
		if (seen.has(id)) continue
		seen.add(id)
		out.push({ namespace: match[1], name: match[2] })
	}
	return out
}

/** Replace each reference with its value. Unknown variables become an empty string. */
export async function substitute(text: string, lookup: Lookup): Promise<string> {
	const refs = findReferences(text)
	if (refs.length === 0) return text
	const values = new Map<string, string>()
	await Promise.all(
		refs.map(async (ref) => {
			values.set(`${ref.namespace}:${ref.name}`, (await lookup(ref.namespace, ref.name)) ?? '')
		}),
	)
	return text.replace(REFERENCE, (_all, ns: string, name: string) => values.get(`${ns}:${name}`) ?? '')
}

type Value = string | number | boolean

type Token =
	| { kind: 'value'; value: Value }
	| { kind: 'op'; op: string }
	| { kind: 'paren'; open: boolean }

const OPERATORS = ['==', '!=', '>=', '<=', '&&', '||', '>', '<', '!']

function tokenize(source: string): Token[] {
	const tokens: Token[] = []
	let i = 0
	while (i < source.length) {
		const c = source[i]
		if (/\s/.test(c)) {
			i++
			continue
		}
		if (c === '(' || c === ')') {
			tokens.push({ kind: 'paren', open: c === '(' })
			i++
			continue
		}
		const op = OPERATORS.find((o) => source.startsWith(o, i))
		if (op) {
			tokens.push({ kind: 'op', op })
			i += op.length
			continue
		}
		if (c === '"' || c === "'") {
			const end = source.indexOf(c, i + 1)
			if (end < 0) throw new Error('Unclosed quote')
			tokens.push({ kind: 'value', value: source.slice(i + 1, end) })
			i = end + 1
			continue
		}
		let j = i
		while (j < source.length && !/[\s()=!<>&|"']/.test(source[j])) j++
		if (j === i) throw new Error(`Unexpected "${c}"`)
		tokens.push({ kind: 'value', value: literal(source.slice(i, j)) })
		i = j
	}
	return tokens
}

function literal(word: string): Value {
	if (word === 'true') return true
	if (word === 'false') return false
	if (word !== '' && !Number.isNaN(Number(word))) return Number(word)
	return word
}

function truthy(value: Value): boolean {
	if (typeof value === 'boolean') return value
	if (typeof value === 'number') return value !== 0
	return value !== '' && value !== 'false' && value !== '0'
}

function compare(a: Value, op: string, b: Value): boolean {
	const na = typeof a === 'number' ? a : Number(a)
	const nb = typeof b === 'number' ? b : Number(b)
	const numeric = String(a).trim() !== '' && String(b).trim() !== '' && !Number.isNaN(na) && !Number.isNaN(nb)
	switch (op) {
		case '==':
			return numeric ? na === nb : String(a) === String(b)
		case '!=':
			return numeric ? na !== nb : String(a) !== String(b)
		case '>':
			return numeric && na > nb
		case '<':
			return numeric && na < nb
		case '>=':
			return numeric && na >= nb
		case '<=':
			return numeric && na <= nb
		default:
			throw new Error(`Unknown operator ${op}`)
	}
}

/** Recursive descent: or -> and -> not -> comparison -> primary. */
function parse(tokens: Token[]): Value {
	let pos = 0
	const peek = (): Token | undefined => tokens[pos]
	const isOp = (op: string): boolean => {
		const t = peek()
		return t?.kind === 'op' && t.op === op
	}

	const primary = (): Value => {
		const t = tokens[pos++]
		if (!t) throw new Error('Expression ends too early')
		if (t.kind === 'value') return t.value
		if (t.kind === 'paren' && t.open) {
			const v = or()
			const close = tokens[pos++]
			if (!close || close.kind !== 'paren' || close.open) throw new Error('Missing )')
			return v
		}
		throw new Error('Unexpected operator')
	}
	const comparison = (): Value => {
		const left = primary()
		const t = peek()
		if (t?.kind === 'op' && ['==', '!=', '>', '<', '>=', '<='].includes(t.op)) {
			pos++
			return compare(left, t.op, primary())
		}
		return left
	}
	const not = (): Value => {
		if (isOp('!')) {
			pos++
			return !truthy(not())
		}
		return comparison()
	}
	const and = (): Value => {
		let v = not()
		while (isOp('&&')) {
			pos++
			const r = not()
			v = truthy(v) && truthy(r)
		}
		return v
	}
	const or = (): Value => {
		let v = and()
		while (isOp('||')) {
			pos++
			const r = and()
			v = truthy(v) || truthy(r)
		}
		return v
	}

	const result = or()
	if (pos < tokens.length) throw new Error('Unexpected text after expression')
	return result
}

/**
 * Substitute variables, then evaluate as a condition. Values are quoted before
 * parsing so a variable holding `a && b` is compared as text, not as code.
 */
export async function evaluateCondition(expression: string, lookup: Lookup): Promise<boolean> {
	if (expression.trim() === '') return true
	const refs = findReferences(expression)
	const values = new Map<string, string>()
	await Promise.all(
		refs.map(async (r) => values.set(`${r.namespace}:${r.name}`, (await lookup(r.namespace, r.name)) ?? '')),
	)
	const quoted = expression.replace(REFERENCE, (_all, ns: string, name: string) => {
		const value = values.get(`${ns}:${name}`) ?? ''
		return /^-?\d+(\.\d+)?$/.test(value) || value === 'true' || value === 'false'
			? value
			: `"${value.replace(/"/g, "'")}"`
	})
	return truthy(parse(tokenize(quoted)))
}
