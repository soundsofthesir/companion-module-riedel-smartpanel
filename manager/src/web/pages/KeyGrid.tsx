import { useState } from 'react'
import { TRIGGERS, type PanelConfig, type Rule } from '../../shared/types'
import { parseKeySpec } from '../../shared/keys'
import { describeAction, keyCount, keyStateFrom } from '../model'

interface KeyGridProps {
	panel: PanelConfig
	subPanel: number
	variables: Record<string, string>
	rules: Rule[]
	panels: PanelConfig[]
	selected: number | null
	onSelect: (key: number) => void
}

/**
 * Keys as they sit on the hardware: one block of eight columns per keybank
 * display, the blocks side by side. A master's top row reads 1-8 then 17-24
 * and its bottom row 9-16 then 25-32; an expansion panel is 1-8 then 9-16.
 */
export function keyBanks(keys: number[]): number[][] {
	const perBank = keys.length > 16 ? 16 : 8
	const banks: number[][] = []
	for (let i = 0; i < keys.length; i += perBank) banks.push(keys.slice(i, i + perBank))
	return banks
}

const triggerLabel = (id: string): string => TRIGGERS.find((t) => t.id === id)?.label ?? id

interface Hover {
	key: number
	left: number
	top: number
	below: boolean
}

/** The panel's keys as they sit on the hardware, eight to a row, with live state drawn on each. */
export function KeyGrid({ panel, subPanel, variables, rules, panels, selected, onSelect }: KeyGridProps) {
	const [hover, setHover] = useState<Hover | null>(null)
	const rulesOn = (key: number): Rule[] =>
		rules
			.filter((r) => r.subPanel === subPanel && r.key === key)
			.sort((a, b) => TRIGGERS.findIndex((t) => t.id === a.trigger) - TRIGGERS.findIndex((t) => t.id === b.trigger))
	const hovered = hover ? rulesOn(hover.key) : []

	const watched = new Set(parseKeySpec(panel.watchedKeys[String(subPanel)] ?? ''))
	const keys = Array.from({ length: keyCount(subPanel) }, (_, i) => i + 1)
	const banks = keyBanks(keys)

	return (
		<div className="key-banks">
			{banks.map((bank, b) => (
				<div className="key-grid" key={b}>
					{bank.map((key) => {
						const s = keyStateFrom(variables, panel.slug, subPanel, key)
						const count = rulesOn(key).length
						const classes = [
							'key',
							watched.has(key) ? '' : 'unwatched',
							selected === key ? 'selected' : '',
							s.muted ? 'muted' : '',
							s.button === 'Pressed' ? 'pressed' : '',
							s.lever === 'Up' ? 'lever-up' : s.lever === 'Down' ? 'lever-down' : '',
						]
						return (
							<button
								key={key}
								className={classes.filter(Boolean).join(' ')}
								onClick={() => onSelect(key)}
								onMouseEnter={(e) => {
									if (!count) return
									const box = e.currentTarget.getBoundingClientRect()
									const below = box.top < 220
									setHover({ key, left: box.left + box.width / 2, top: below ? box.bottom + 6 : box.top - 6, below })
								}}
								onMouseLeave={() => setHover(null)}
								aria-pressed={selected === key}
								aria-label={`Key ${key}${s.muted ? ', muted' : ''}${count ? `, ${count} rules` : ''}`}
							>
								<span className="key-num mono">{key}</span>
								{s.muted && (
									<svg className="mute-glyph" viewBox="0 0 16 16" aria-hidden>
										<path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />
										<path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.6" />
									</svg>
								)}
								{count > 0 && <span className="rule-count mono">{count}</span>}
								{s.volume !== undefined && (
									<span className="volume" aria-hidden>
										<span style={{ transform: `scaleX(${Math.min(1, Math.max(0, s.volume))})` }} />
									</span>
								)}
							</button>
						)
					})}
				</div>
			))}
			{hover && hovered.length > 0 && (
				<div
					className={`key-hover ${hover.below ? 'below' : ''}`}
					style={{ left: hover.left, top: hover.top }}
					role="tooltip"
				>
					{hovered.map((rule) => (
						<div key={rule.id} className={`hover-rule ${rule.enabled ? '' : 'off'}`}>
							<div className="hover-trigger">
								{triggerLabel(rule.trigger)}
								{rule.name && <span> · {rule.name}</span>}
								{!rule.enabled && <span className="chip off">Off</span>}
							</div>
							{rule.condition && <div className="mono hover-if">if {rule.condition}</div>}
							{rule.steps.map((actions, n) => (
								<div key={n}>
									{rule.steps.length > 1 && <div className="hover-step">Step {n + 1}</div>}
									<ol>
										{actions.map((a) => (
											<li key={a.id}>{describeAction(a, panels)}</li>
										))}
									</ol>
								</div>
							))}
						</div>
					))}
				</div>
			)}
		</div>
	)
}
