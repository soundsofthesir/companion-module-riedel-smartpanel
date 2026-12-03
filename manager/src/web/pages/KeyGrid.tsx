import type { PanelConfig, Rule } from '../../shared/types'
import { parseKeySpec } from '../../shared/keys'
import { keyCount, keyStateFrom } from '../model'

interface KeyGridProps {
	panel: PanelConfig
	subPanel: number
	variables: Record<string, string>
	rules: Rule[]
	selected: number | null
	onSelect: (key: number) => void
}

const COLS = 8

/** The panel's keys as they sit on the hardware, eight to a row, with live state drawn on each. */
export function KeyGrid({ panel, subPanel, variables, rules, selected, onSelect }: KeyGridProps) {
	const watched = new Set(parseKeySpec(panel.watchedKeys[String(subPanel)] ?? ''))
	const keys = Array.from({ length: keyCount(subPanel) }, (_, i) => i + 1)
	// The master draws keys 1-16 on one display and 17-32 on the other.
	const banks = subPanel === 0 ? [keys.slice(0, 16), keys.slice(16)] : [keys]

	return (
		<div className="key-banks">
			{banks.map((bank, b) => (
				<div className="key-grid" key={b} style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}>
					{bank.map((key) => {
						const s = keyStateFrom(variables, panel.slug, subPanel, key)
						const count = rules.filter((r) => r.subPanel === subPanel && r.key === key).length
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
		</div>
	)
}
