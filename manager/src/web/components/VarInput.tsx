import { useMemo, useRef, useState, type KeyboardEvent } from 'react'

interface VarInputProps {
	value: string
	onChange: (value: string) => void
	/** Every known variable id, `namespace:name`. */
	variables: string[]
	placeholder?: string
	id?: string
	mono?: boolean
	label?: string
}

export const EVENT_VARS = ['event:key', 'event:sub_panel', 'event:trigger', 'event:steps', 'event:panel']
const MAX_SUGGESTIONS = 12

/**
 * Text input that suggests variables after `$(`, the way Companion does.
 * Tab or Enter inserts the highlighted one.
 */
export function VarInput({ value, onChange, variables, placeholder, id, mono = true, label }: VarInputProps) {
	const ref = useRef<HTMLInputElement>(null)
	const [caret, setCaret] = useState(0)
	const [focused, setFocused] = useState(false)
	const [active, setActive] = useState(0)

	const open = value.lastIndexOf('$(', caret)
	const partial = open >= 0 && !value.slice(open, caret).includes(')') ? value.slice(open + 2, caret) : null

	const suggestions = useMemo(() => {
		if (partial === null) return []
		const q = partial.toLowerCase()
		return [...EVENT_VARS, ...variables].filter((v) => v.toLowerCase().includes(q)).slice(0, MAX_SUGGESTIONS)
	}, [partial, variables])

	const insert = (variable: string): void => {
		const next = `${value.slice(0, open)}$(${variable})${value.slice(caret)}`
		onChange(next)
		const pos = open + variable.length + 3
		requestAnimationFrame(() => {
			ref.current?.setSelectionRange(pos, pos)
			setCaret(pos)
		})
	}

	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
		if (suggestions.length === 0) return
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault()
			const step = e.key === 'ArrowDown' ? 1 : -1
			setActive((a) => (a + step + suggestions.length) % suggestions.length)
		} else if (e.key === 'Enter' || e.key === 'Tab') {
			e.preventDefault()
			insert(suggestions[Math.min(active, suggestions.length - 1)])
		} else if (e.key === 'Escape') {
			setFocused(false)
		}
	}

	const showList = focused && suggestions.length > 0

	return (
		<div className="var-input">
			<input
				ref={ref}
				id={id}
				aria-label={label}
				className={mono ? 'mono' : ''}
				value={value}
				placeholder={placeholder}
				spellCheck={false}
				autoComplete="off"
				role="combobox"
				aria-expanded={showList}
				onChange={(e) => {
					onChange(e.target.value)
					setCaret(e.target.selectionStart ?? 0)
					setActive(0)
				}}
				onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
				onKeyDown={onKeyDown}
				onFocus={() => setFocused(true)}
				onBlur={() => setTimeout(() => setFocused(false), 120)}
			/>
			{showList && (
				<ul className="suggestions" role="listbox">
					{suggestions.map((s, i) => (
						<li
							key={s}
							role="option"
							aria-selected={i === active}
							className={i === active ? 'active' : ''}
							onMouseDown={(e) => {
								e.preventDefault()
								insert(s)
							}}
						>
							$({s})
						</li>
					))}
				</ul>
			)}
		</div>
	)
}
