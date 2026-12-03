import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

const COOKIE = 'pm_session'
const SESSION_DAYS = 30

export function hashPassword(password: string): string {
	const salt = randomBytes(16).toString('hex')
	return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`
}

export function checkPassword(password: string, stored: string): boolean {
	const [salt, hash] = stored.split(':')
	if (!salt || !hash) return false
	const expected = Buffer.from(hash, 'hex')
	const actual = scryptSync(password, salt, expected.length)
	return timingSafeEqual(expected, actual)
}

/**
 * Login sessions, held in memory. A restart logs everyone out, which is fine
 * for a tool with one shared password.
 */
export class Sessions {
	private tokens = new Map<string, number>()

	create(): { token: string; cookie: string } {
		const token = randomBytes(24).toString('hex')
		const maxAge = SESSION_DAYS * 86400
		this.tokens.set(token, Date.now() + maxAge * 1000)
		return { token, cookie: `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}` }
	}

	destroy(req: IncomingMessage): string {
		const token = readCookie(req)
		if (token) this.tokens.delete(token)
		return `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
	}

	/** Drop every session, e.g. after the password changes. */
	clear(): void {
		this.tokens.clear()
	}

	valid(req: IncomingMessage): boolean {
		const token = readCookie(req)
		if (!token) return false
		const expires = this.tokens.get(token)
		if (!expires || expires < Date.now()) {
			this.tokens.delete(token)
			return false
		}
		return true
	}
}

function readCookie(req: IncomingMessage): string | undefined {
	for (const part of (req.headers.cookie ?? '').split(';')) {
		const [name, value] = part.trim().split('=')
		if (name === COOKIE && value) return value
	}
	return undefined
}
