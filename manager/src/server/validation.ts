import { z } from 'zod'
import { ACTIONS } from '../shared/actions.js'
import type { ActionType } from '../shared/types.js'

const slug = z
	.string()
	.trim()
	.regex(/^[a-z0-9_-]{1,32}$/, 'Variable id: lower-case letters, digits, - and _ only')
	.refine((s) => !['internal', 'custom', 'event'].includes(s), 'That variable id is reserved')

const host = z
	.string()
	.trim()
	.regex(/^[A-Za-z0-9.-]{1,253}$/, 'Not a valid address')

export const panelInput = z.object({
	name: z.string().trim().min(1).max(64),
	slug,
	target: z.discriminatedUnion('mode', [
		z.object({ mode: z.literal('ip'), host }),
		z.object({ mode: z.literal('raceControl'), seat: z.number().int().min(1).max(999) }),
	]),
	port: z.number().int().min(1).max(65535),
	enabled: z.boolean(),
	monitorKeys: z.boolean(),
	readDisplays: z.boolean(),
	watchedKeys: z.record(z.string().regex(/^[0-4]$/), z.string().max(200)),
	artist: z.object({ node: z.number().int().min(0), port: z.number().int().min(0) }).optional(),
})

const actionTypes = ACTIONS.map((a) => a.type) as [ActionType, ...ActionType[]]

export const ruleInput = z.object({
	panelId: z.string().min(1),
	subPanel: z.number().int().min(0).max(4),
	key: z.number().int().min(1).max(32),
	trigger: z.enum(['press', 'release', 'lever_up', 'lever_down', 'lever_centre', 'turn']),
	enabled: z.boolean(),
	name: z.string().max(100),
	condition: z.string().max(1000),
	steps: z
		.array(
			z
				.array(
					z.object({
						id: z.string().min(1).max(64),
						type: z.enum(actionTypes),
						options: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean()])),
					}),
				)
				.max(50),
		)
		.min(1, 'A rule needs at least one step')
		.max(20),
})

const keyRef = z.object({
	panelId: z.string().min(1),
	subPanel: z.number().int().min(0).max(4),
	key: z.number().int().min(1).max(32),
})

export const keyPasteInput = z.object({
	source: keyRef,
	rules: z.array(ruleInput.omit({ panelId: true, subPanel: true, key: true })).max(6),
	targets: z.array(keyRef).min(1).max(160),
	move: z.boolean(),
})

export const settingsInput = z.object({
	companionUrl: z.string().trim().url(),
	companionWatch: z.array(z.string().regex(/^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$/)).max(500),
	rrcs: z.object({ host: z.union([host, z.literal('')]), port: z.number().int().min(1).max(65535) }),
})

const label = z.object({ id: z.number().int().min(1).max(999), label: z.string().trim().min(1, 'Every name needs text').max(64) })
const ipv4 = z
	.string()
	.trim()
	.refine((v) => v === '' || isIpv4(v), 'Not an IPv4 address')

function isIpv4(value: string): boolean {
	const parts = value.split('.')
	return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)
}

const uniqueIds = (items: Array<{ id: number }>): boolean => new Set(items.map((i) => i.id)).size === items.length

export const seatsInput = z
	.object({
		sessions: z.array(label).min(1).max(20).refine(uniqueIds, 'Session ids repeat'),
		seats: z
			.array(label.extend({ ips: z.record(z.string().regex(/^\d+$/), ipv4) }))
			.max(100)
			.refine(uniqueIds, 'Seat ids repeat'),
		pattern: z.object({
			subnet: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/, 'Subnet is the first three octets, e.g. 10.0.0'),
			base: z.number().int().min(0).max(254),
			stride: z.number().int().min(1).max(50),
		}),
	})

export const customInput = z.object({ value: z.string().max(2000) })
export const customName = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/)
