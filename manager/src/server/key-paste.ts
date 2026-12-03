import { randomUUID } from 'node:crypto'
import { SELF_PANEL } from '../shared/actions.js'
import { formatKeySpec, parseKeySpec } from '../shared/keys.js'
import { conditionKeys } from '../shared/condition.js'
import type { KeyRef, PanelConfig, Rule } from '../shared/types.js'
import type { Data } from './store.js'

export interface KeyPaste {
	source: KeyRef
	/** The source key's rules as they were copied. */
	rules: Array<Omit<Rule, 'id' | 'panelId' | 'subPanel' | 'key'>>
	targets: KeyRef[]
	/** Cut: clear the source key once it has been pasted. */
	move: boolean
}

const sameKey = (a: KeyRef, b: KeyRef): boolean => a.panelId === b.panelId && a.subPanel === b.subPanel && a.key === b.key
const onKey = (rule: Rule, ref: KeyRef): boolean => sameKey(rule, ref)

export function setWatched(panel: PanelConfig, subPanel: number, key: number, on: boolean): PanelConfig {
	const keys = parseKeySpec(panel.watchedKeys[String(subPanel)] ?? '').filter((k) => k !== key)
	const spec = formatKeySpec(on ? [...keys, key] : keys)
	return { ...panel, watchedKeys: { ...panel.watchedKeys, [String(subPanel)]: spec } }
}

/** Steps that act on the copied key's own attached panel follow the key to its new one. */
function retarget(rule: KeyPaste['rules'][number], from: KeyRef, to: KeyRef): KeyPaste['rules'][number] {
	const steps = rule.steps.map((actions) =>
		actions.map((a) => {
			const self = a.options.panel === SELF_PANEL || a.options.panel === to.panelId
			if (!self || a.options.subPanel !== from.subPanel) return { ...a, id: randomUUID() }
			return { ...a, id: randomUUID(), options: { ...a.options, subPanel: to.subPanel } }
		}),
	)
	return { ...rule, steps }
}

/**
 * Make each target key a copy of the source: watched, with the copied rules
 * replacing its own. A move then clears the source key.
 */
export function pasteKey(data: Data, paste: KeyPaste): Data {
	const targets = paste.targets.filter((t) => !sameKey(t, paste.source))
	for (const t of targets) if (!data.panels.some((p) => p.id === t.panelId)) throw new Error('No such panel')

	const kept = data.rules.filter(
		(r) => !targets.some((t) => onKey(r, t)) && !(paste.move && onKey(r, paste.source)),
	)
	const added: Rule[] = targets.flatMap((t) =>
		paste.rules.map((rule) => ({ ...retarget(rule, paste.source, t), id: randomUUID(), ...t })),
	)
	const panels = data.panels.map((p) => {
		let next = p
		for (const t of targets) if (t.panelId === p.id) next = setWatched(next, t.subPanel, t.key, true)
		if (paste.move && paste.source.panelId === p.id && targets.length > 0)
			next = setWatched(next, paste.source.subPanel, paste.source.key, false)
		return next
	})
	return { ...data, panels, rules: [...kept, ...added] }
}

/** Watch every key a condition reads, so its button and lever variables stay current. */
export function watchConditionKeys(data: Data, condition: string): Data {
	const keys = conditionKeys(condition)
	if (keys.length === 0) return data
	const panels = data.panels.map((p) => {
		let next = p
		for (const k of keys)
			if (k.panel === p.slug && !parseKeySpec(next.watchedKeys[String(k.subPanel)] ?? '').includes(k.key))
				next = setWatched(next, k.subPanel, k.key, true)
		return next
	})
	return { ...data, panels }
}
