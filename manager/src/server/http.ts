import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'
import { z } from 'zod'
import type { LiveMessage, PanelConfig, PublicSettings, Rule } from '../shared/types.js'
import { Sessions, checkPassword, hashPassword } from './auth.js'
import { listCompanionPanels } from './companion-import.js'
import { errorText, type PanelManager } from './manager.js'
import type { Logger } from './log.js'
import type { Store } from './store.js'
import type { VariableStore } from './variables.js'
import { customInput, customName, keyPasteInput, panelInput, ruleInput, seatsInput, settingsInput } from './validation.js'
import { pasteKey, watchConditionKeys } from './key-paste.js'
import { duplicateIps } from '../shared/seats.js'

const MAX_BODY = 256 * 1024
const MIME: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.svg': 'image/svg+xml',
	'.json': 'application/json',
}

class HttpError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message)
	}
}

interface Deps {
	store: Store
	manager: PanelManager
	vars: VariableStore
	log: Logger
	webRoot: string
}

type Handler = (req: IncomingMessage, params: string[]) => Promise<unknown>

export function createHttpServer({ store, manager, vars, log, webRoot }: Deps): Server {
	const sessions = new Sessions()
	const authRequired = (): boolean => store.get().settings.passwordHash !== ''
	const authed = (req: IncomingMessage): boolean => !authRequired() || sessions.valid(req)

	const publicSettings = (): PublicSettings => {
		const { passwordHash, ...rest } = store.get().settings
		return { ...rest, hasPassword: passwordHash !== '' }
	}

	const broadcast = (msg: LiveMessage): void => {
		const text = JSON.stringify(msg)
		for (const client of live.clients) if (client.readyState === WebSocket.OPEN) client.send(text)
	}
	const broadcastConfig = (): void => {
		const { panels, rules } = store.get()
		broadcast({ type: 'config', panels, rules, settings: publicSettings() })
	}

	const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
		const result = schema.safeParse(value)
		if (!result.success) {
			const issue = result.error.issues[0]
			throw new HttpError(400, `${issue.path.join('.') || 'input'}: ${issue.message}`)
		}
		return result.data
	}

	const uniqueSlug = (panel: { slug: string }, id: string): void => {
		if (store.get().panels.some((p) => p.slug === panel.slug && p.id !== id))
			throw new HttpError(409, `Variable id "${panel.slug}" is already used by another panel`)
	}

	const routes: Array<[string, RegExp, Handler]> = [
		['GET', /^\/api\/session$/, async (req) => ({ required: authRequired(), authenticated: authed(req) })],
		[
			'POST',
			/^\/api\/panels$/,
			async (req) => {
				const input = parse(panelInput, await readJson(req))
				const id = randomUUID()
				uniqueSlug(input, id)
				const panel: PanelConfig = { id, ...input }
				store.update((d) => ({ ...d, panels: [...d.panels, panel] }))
				manager.syncPanels()
				log.info('Config', `Added panel ${panel.name}`)
				broadcastConfig()
				return panel
			},
		],
		[
			'PUT',
			/^\/api\/panels\/([\w-]+)$/,
			async (req, [id]) => {
				const input = parse(panelInput, await readJson(req))
				if (!store.get().panels.some((p) => p.id === id)) throw new HttpError(404, 'No such panel')
				uniqueSlug(input, id)
				const panel: PanelConfig = { id, ...input }
				store.update((d) => ({ ...d, panels: d.panels.map((p) => (p.id === id ? panel : p)) }))
				manager.syncPanels()
				broadcastConfig()
				return panel
			},
		],
		[
			'DELETE',
			/^\/api\/panels\/([\w-]+)$/,
			async (_req, [id]) => {
				const panel = store.get().panels.find((p) => p.id === id)
				if (!panel) throw new HttpError(404, 'No such panel')
				store.update((d) => ({
					...d,
					panels: d.panels.filter((p) => p.id !== id),
					rules: d.rules.filter((r) => r.panelId !== id),
				}))
				manager.syncPanels()
				log.info('Config', `Removed panel ${panel.name} and its rules`)
				broadcastConfig()
				return { ok: true }
			},
		],
		[
			'POST',
			/^\/api\/panels\/([\w-]+)\/reboot$/,
			async (_req, [id]) => {
				const conn = manager.connection(id)
				if (!conn) throw new HttpError(404, 'No such panel')
				try {
					log.warn('Config', `Rebooting ${conn.reboot()}`)
				} catch (err) {
					throw new HttpError(409, errorText(err))
				}
				return { ok: true }
			},
		],
		[
			'POST',
			/^\/api\/rules$/,
			async (req) => {
				const rule: Rule = { id: randomUUID(), ...parse(ruleInput, await readJson(req)) }
				if (!store.get().panels.some((p) => p.id === rule.panelId)) throw new HttpError(400, 'No such panel')
				store.update((d) => watchConditionKeys({ ...d, rules: [...d.rules, rule] }, rule.condition))
				manager.syncPanels()
				broadcastConfig()
				return rule
			},
		],
		[
			'PUT',
			/^\/api\/rules\/([\w-]+)$/,
			async (req, [id]) => {
				const rule: Rule = { id, ...parse(ruleInput, await readJson(req)) }
				if (!store.get().rules.some((r) => r.id === id)) throw new HttpError(404, 'No such rule')
				store.update((d) => watchConditionKeys({ ...d, rules: d.rules.map((r) => (r.id === id ? rule : r)) }, rule.condition))
				manager.syncPanels()
				broadcastConfig()
				return rule
			},
		],
		[
			'DELETE',
			/^\/api\/rules\/([\w-]+)$/,
			async (_req, [id]) => {
				store.update((d) => ({ ...d, rules: d.rules.filter((r) => r.id !== id) }))
				broadcastConfig()
				return { ok: true }
			},
		],
		[
			'POST',
			/^\/api\/keys\/paste$/,
			async (req) => {
				const paste = parse(keyPasteInput, await readJson(req))
				try {
					store.update((d) => pasteKey(d, paste))
				} catch (err) {
					throw new HttpError(400, errorText(err))
				}
				manager.syncPanels()
				broadcastConfig()
				return { ok: true }
			},
		],
		[
			'POST',
			/^\/api\/rules\/([\w-]+)\/run$/,
			async (_req, [id]) => {
				const rule = store.get().rules.find((r) => r.id === id)
				if (!rule) throw new HttpError(404, 'No such rule')
				log.info('Test', `Running "${rule.name || 'rule'}" by hand`)
				await manager.runRule(rule)
				return { ok: true }
			},
		],
		[
			'PUT',
			/^\/api\/settings$/,
			async (req) => {
				const input = parse(settingsInput, await readJson(req))
				store.update((d) => ({ ...d, settings: { ...d.settings, ...input } }))
				broadcastConfig()
				return publicSettings()
			},
		],
		[
			'PUT',
			/^\/api\/seats$/,
			async (req) => {
				const input = parse(seatsInput, await readJson(req))
				const clash = duplicateIps(input)[0]
				if (clash) throw new HttpError(400, `${clash.ip} is used by ${clash.where.join(' and ')}`)
				const { panels, settings } = store.get()
				const inUse = panels.find(
					(p) => p.target.mode === 'raceControl' && !input.seats.some((s) => s.id === (p.target as { seat: number }).seat),
				)
				if (inUse) throw new HttpError(409, `${inUse.name} uses a seat that was removed. Move it to another seat first.`)
				const before = settings.raceControl
				store.update((d) => ({ ...d, settings: { ...d.settings, raceControl: input } }))
				// A panel on a seat whose addresses changed has to look for its panel again.
				const changed = input.seats
					.filter((seat) => {
						const old = before.seats.find((s) => s.id === seat.id)
						return JSON.stringify(old?.ips) !== JSON.stringify(seat.ips)
					})
					.map((s) => s.id)
				manager.restartSeats(changed)
				log.info('Config', 'Seats saved')
				broadcastConfig()
				return input
			},
		],
		[
			'PUT',
			/^\/api\/settings\/password$/,
			async (req) => {
				const { password } = parse(z.object({ password: z.string().max(200) }), await readJson(req))
				store.update((d) => ({ ...d, settings: { ...d.settings, passwordHash: password ? hashPassword(password) : '' } }))
				sessions.clear()
				log.info('Config', password ? 'Password changed' : 'Password removed')
				broadcastConfig()
				return { ok: true }
			},
		],
		[
			'PUT',
			/^\/api\/custom\/([\w.-]+)$/,
			async (req, [name]) => {
				parse(customName, name)
				manager.setCustom(name, parse(customInput, await readJson(req)).value)
				return { ok: true }
			},
		],
		[
			'DELETE',
			/^\/api\/custom\/([\w.-]+)$/,
			async (_req, [name]) => {
				manager.deleteCustom(name)
				return { ok: true }
			},
		],
		['GET', /^\/api\/companion\/panels$/, async () => listCompanionPanels()],
		[
			'GET',
			/^\/api\/companion\/variable\/([\w.-]+)\/([\w.-]+)$/,
			async (_req, [ns, name]) => ({ value: (await manager.lookup(ns, name)) ?? null }),
		],
	]

	const server = createServer((req, res) => {
		void handle(req, res).catch((error: unknown) => {
			const status = error instanceof HttpError ? error.status : 500
			if (status === 500) log.error('HTTP', `${req.method} ${req.url}: ${errorText(error)}`)
			sendJson(res, status, { error: errorText(error) })
		})
	})

	const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
		const url = new URL(req.url ?? '/', 'http://localhost')
		const path = url.pathname

		if (path === '/api/login' && req.method === 'POST') {
			const { password } = parse(z.object({ password: z.string() }), await readJson(req))
			const hash = store.get().settings.passwordHash
			if (hash && !checkPassword(password, hash)) {
				await new Promise((r) => setTimeout(r, 500))
				throw new HttpError(401, 'Wrong password')
			}
			res.setHeader('Set-Cookie', sessions.create().cookie)
			return sendJson(res, 200, { ok: true })
		}
		if (path === '/api/logout' && req.method === 'POST') {
			res.setHeader('Set-Cookie', sessions.destroy(req))
			return sendJson(res, 200, { ok: true })
		}

		if (path.startsWith('/api/')) {
			const isSession = path === '/api/session'
			if (!isSession && !authed(req)) throw new HttpError(401, 'Log in first')
			// Same-origin check on writes: a page on another site cannot drive the panels.
			if (req.method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'Cross-site request refused')
			for (const [method, pattern, handler] of routes) {
				if (method !== req.method) continue
				const match = pattern.exec(path)
				if (match) return sendJson(res, 200, await handler(req, match.slice(1)))
			}
			throw new HttpError(404, 'Not found')
		}

		await serveStatic(webRoot, path, res)
	}

	const live = new WebSocketServer({ noServer: true })
	server.on('upgrade', (req, socket, head) => {
		const url = new URL(req.url ?? '/', 'http://localhost')
		if (url.pathname !== '/live' || !authed(req) || !sameOrigin(req)) {
			socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
			socket.destroy()
			return
		}
		live.handleUpgrade(req, socket, head, (ws) => {
			const { panels, rules } = store.get()
			const snapshot: LiveMessage = {
				type: 'snapshot',
				panels,
				rules,
				status: manager.statuses(),
				variables: vars.snapshot(),
				log: log.recent(),
				settings: publicSettings(),
			}
			ws.send(JSON.stringify(snapshot))
		})
	})

	vars.on('changes', (changes: Record<string, string | null>) => broadcast({ type: 'variables', changes }))
	manager.on('status', (status) => broadcast({ type: 'status', status }))
	log.on('entry', (entry) => broadcast({ type: 'log', entry }))

	return server
}

function sameOrigin(req: IncomingMessage): boolean {
	const origin = req.headers.origin
	if (!origin) return true
	try {
		return new URL(origin).host === req.headers.host
	} catch {
		return false
	}
}

async function readJson(req: IncomingMessage): Promise<unknown> {
	let size = 0
	const chunks: Buffer[] = []
	for await (const chunk of req) {
		size += (chunk as Buffer).length
		if (size > MAX_BODY) throw new HttpError(413, 'Request too large')
		chunks.push(chunk as Buffer)
	}
	if (chunks.length === 0) return {}
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8'))
	} catch {
		throw new HttpError(400, 'Body is not valid JSON')
	}
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
	res.end(JSON.stringify(body))
}

async function serveStatic(root: string, path: string, res: ServerResponse): Promise<void> {
	const safe = normalize(path).replace(/^(\.\.[/\\])+/, '')
	const file = join(root, safe === '/' ? 'index.html' : safe)
	const headers = {
		'X-Content-Type-Options': 'nosniff',
		'X-Frame-Options': 'DENY',
		'Referrer-Policy': 'same-origin',
	}
	try {
		if (!file.startsWith(root)) throw new Error('outside root')
		const body = await readFile(file)
		const cache = file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
		res.writeHead(200, { ...headers, 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': cache })
		res.end(body)
	} catch {
		// Unknown paths get the app, so a reload on a client-side route still works.
		try {
			const body = await readFile(join(root, 'index.html'))
			res.writeHead(200, { ...headers, 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' })
			res.end(body)
		} catch {
			res.writeHead(404, headers)
			res.end('Web app not built. Run npm run build.')
		}
	}
}
