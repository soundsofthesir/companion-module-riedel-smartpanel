import { formatKeySpec, parseKeySpec } from '../../shared/keys'
import { VarInput } from './VarInput'
import { keyBanks } from '../pages/KeyGrid'

const FIRED = '$(event:key)'
const COLS = 8

interface KeyPickerProps {
	id: string
	/** Key spec, e.g. `$(event:key),1-4`. */
	value: string
	keyCount: number
	/** The firing key, when it sits on a different attached panel from the one this action aims at. */
	fired?: { key: number; panel: string }
	variables: string[]
	onChange: (value: string) => void
}

interface ParsedSpec {
	fired: boolean
	keys: number[]
	/** Tokens holding other variables, kept as typed. */
	extra: string[]
}

export function parseSpec(value: string): ParsedSpec {
	const tokens = value
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean)
	const variables = tokens.filter((t) => t.includes('$('))
	return {
		fired: variables.includes(FIRED),
		keys: parseKeySpec(tokens.filter((t) => !t.includes('$(')).join(',')),
		extra: variables.filter((t) => t !== FIRED),
	}
}

export function buildSpec({ fired, keys, extra }: ParsedSpec): string {
	return [fired ? FIRED : '', formatKeySpec(keys), ...extra].filter(Boolean).join(',')
}

/** Click keys to target them; the text field below holds the same list for ranges or variables. */
export function KeyPicker({ id, value, keyCount, fired, variables, onChange }: KeyPickerProps) {
	const spec = parseSpec(value)
	const selected = new Set(spec.keys)
	const toggle = (key: number): void => {
		const keys = selected.has(key) ? spec.keys.filter((k) => k !== key) : [...spec.keys, key]
		onChange(buildSpec({ ...spec, keys }))
	}

	return (
		<div className="key-picker">
			<button
				type="button"
				className={`fired ${spec.fired ? 'on' : ''} ${spec.fired && fired && fired.key > keyCount ? 'missing' : ''}`}
				title={fired && fired.key > keyCount ? `${fired.panel} has no key ${fired.key}` : undefined}
				aria-pressed={spec.fired}
				onClick={() => onChange(buildSpec({ ...spec, fired: !spec.fired }))}
			>
				{fired ? `Key ${fired.key} on ${fired.panel}` : 'Key that fired'}
			</button>
			<div className="picker-banks" role="group" aria-label="Keys">
				{keyBanks(Array.from({ length: keyCount }, (_, i) => i + 1)).map((bank) => (
					<div key={bank[0]} className="picker-grid" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}>
						{bank.map((key) => (
							<button
								type="button"
								key={key}
								className={selected.has(key) ? 'on' : ''}
								aria-pressed={selected.has(key)}
								onClick={() => toggle(key)}
							>
								{key}
							</button>
						))}
					</div>
				))}
			</div>
			<VarInput id={id} value={value} variables={variables} placeholder="1-4,7" onChange={onChange} />
		</div>
	)
}
