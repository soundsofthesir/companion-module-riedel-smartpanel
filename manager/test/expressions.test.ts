import { describe, expect, it } from 'vitest'
import { evaluateCondition, findReferences, substitute, type Lookup } from '../src/server/expressions.js'

const values: Record<string, string> = {
	'rc1:key_3_muted': 'true',
	'rc1:key_3_volume': '42',
	'rc1:session': 'Session 2',
	'custom:mode': 'a && b',
	'event:key': '7',
}
const lookup: Lookup = async (ns, name) => values[`${ns}:${name}`]

describe('substitute', () => {
	it('replaces references with values', async () => {
		expect(await substitute('Key $(event:key) on $(rc1:session)', lookup)).toBe('Key 7 on Session 2')
	})

	it('turns unknown variables into an empty string', async () => {
		expect(await substitute('[$(nope:x)]', lookup)).toBe('[]')
	})

	it('lists each reference once', () => {
		expect(findReferences('$(a:b) $(a:b) $(c:d)')).toEqual([
			{ namespace: 'a', name: 'b' },
			{ namespace: 'c', name: 'd' },
		])
	})
})

describe('evaluateCondition', () => {
	it('treats an empty condition as true', async () => {
		expect(await evaluateCondition('  ', lookup)).toBe(true)
	})

	it('compares booleans, numbers and text', async () => {
		expect(await evaluateCondition('$(rc1:key_3_muted) == true', lookup)).toBe(true)
		expect(await evaluateCondition('$(rc1:key_3_volume) > 40', lookup)).toBe(true)
		expect(await evaluateCondition('$(rc1:key_3_volume) >= 50', lookup)).toBe(false)
		expect(await evaluateCondition('$(rc1:session) == "Session 2"', lookup)).toBe(true)
	})

	it('supports && || ! and parentheses', async () => {
		expect(await evaluateCondition('!($(rc1:key_3_muted) && $(event:key) == 8) || false', lookup)).toBe(true)
		expect(await evaluateCondition('$(rc1:key_3_muted) && $(event:key) == 8', lookup)).toBe(false)
	})

	it('compares a variable holding operators as text, never as code', async () => {
		expect(await evaluateCondition('$(custom:mode) == "a && b"', lookup)).toBe(true)
	})

	it('rejects malformed expressions', async () => {
		await expect(evaluateCondition('(1 == 1', lookup)).rejects.toThrow('Missing )')
		await expect(evaluateCondition('1 == ', lookup)).rejects.toThrow()
	})
})
