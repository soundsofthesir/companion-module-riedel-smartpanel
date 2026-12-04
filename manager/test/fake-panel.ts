import * as jpeg from 'jpeg-js'
import { WebSocketServer, type WebSocket } from 'ws'
import type { AddressInfo } from 'node:net'

/** A keybank display as the panel draws it: 8 x rows cells, a red glyph on muted keys, a bright volume bar. */
export function renderDisplay(rows: number, muted: number[], volumes: Record<number, number>): Buffer {
	const width = 1284
	const height = rows * 130
	const data = Buffer.alloc(width * height * 4)
	const cw = width / 8
	const ch = height / rows
	const paint = (x1: number, y1: number, x2: number, y2: number, rgb: [number, number, number]): void => {
		for (let y = Math.floor(y1); y < Math.floor(y2); y++)
			for (let x = Math.floor(x1); x < Math.floor(x2); x++) {
				const o = (y * width + x) * 4
				data[o] = rgb[0]
				data[o + 1] = rgb[1]
				data[o + 2] = rgb[2]
				data[o + 3] = 255
			}
	}
	paint(0, 0, width, height, [20, 20, 20])
	for (let cell = 0; cell < rows * 8; cell++) {
		const x0 = (cell % 8) * cw
		const y0 = Math.floor(cell / 8) * ch
		if (muted.includes(cell)) paint(x0 + cw * 0.75, y0 + ch * 0.05, x0 + cw * 0.95, y0 + ch * 0.25, [230, 20, 20])
		const level = volumes[cell]
		if (level !== undefined) paint(x0 + cw * 0.06, y0 + ch * 0.67, x0 + cw * level, y0 + ch * 0.73, [220, 220, 220])
	}
	return Buffer.from(jpeg.encode({ data, width, height }, 90).data)
}

export function displayFrame(subPanel: number, displayId: number, image: Buffer): Buffer {
	const mime = Buffer.from('image/jpeg', 'ascii')
	const header = Buffer.alloc(4)
	header.writeUInt8(subPanel, 0)
	header.writeUInt8(displayId, 1)
	header.writeUInt16BE(mime.length, 2)
	return Buffer.concat([header, mime, image])
}

interface Sent {
	path: string
	topic: string
	body: Record<string, unknown>
}

/**
 * A stand-in Smart Panel: answers /websocket and /live-view like the real
 * device, records every command it receives and can push key events.
 */
export class FakePanel {
	readonly received: Sent[] = []
	private server: WebSocketServer
	private live = new Set<WebSocket>()
	private onLive: Array<() => void> = []
	/** Reply bodies by request topic, sent back as `<topic>Response`. */
	readonly replies: Record<string, Record<string, unknown>> = {
		'/NetworkSettings/FetchNetworkSettings': {
			networkSettings: {
				hostName: 'fake',
				networkInterfaceSettings: [
					{ interfaceId: 'Config1', dhcpActive: true, ipv4Settings: { ipAddress: '', prefixLength: 0 } },
					{
						interfaceId: 'Media1',
						dhcpActive: false,
						ipv4Settings: {
							ipAddress: '10.0.0.5',
							prefixLength: 24,
							networkMaskConverted: '255.255.255.0',
							defaultGateway: '10.0.0.1',
						},
					},
				],
			},
		},
		'/NetworkSettings/UpdateNetworkSettings': { result: 'Ok' },
		'/MediaPortAssignment/FetchMediaPortAssignment': {
			mediaPortAssignment: {
				media1ExternalPort: 'ETH1',
				media1Speed: 'Auto',
				media2ExternalPort: 'ETH2',
				media2Speed: 'Auto',
			},
		},
		'/MediaPortAssignment/UpdateMediaPortAssignment': { result: 'Ok' },
	}

	constructor(port = 0) {
		this.server = new WebSocketServer({ port, host: '127.0.0.1' })
		this.server.on('connection', (ws, req) => {
			const path = req.url ?? ''
			if (path === '/live-view') {
				this.live.add(ws)
				ws.on('close', () => this.live.delete(ws))
				setTimeout(() => this.onLive.forEach((f) => f()), 50)
			}
			ws.on('message', (data) => {
				const msg = JSON.parse(String(data)) as { topic: string; body: Record<string, unknown> }
				this.received.push({ path, ...msg })
				if (msg.topic === '/DeviceInfo/FetchDeviceInfo')
					ws.send(JSON.stringify({ topic: '/DeviceInfo/FetchDeviceInfoResponse', body: { deviceName: 'Fake' } }))
				const reply = this.replies[msg.topic]
				if (reply) ws.send(JSON.stringify({ topic: `${msg.topic}Response`, body: reply }))
				if (msg.topic === '/LiveView/FetchPanelInfo')
					ws.send(
						JSON.stringify({
							topic: '/LiveView/FetchPanelInfoResponse',
							body: { panels: [{ panelId: 0 }, { panelId: 1 }] },
						}),
					)
			})
		})
	}

	/** Run when a client opens /live-view, e.g. to send the current displays. */
	onLiveConnect(fn: () => void): void {
		this.onLive.push(fn)
	}

	get port(): number {
		return (this.server.address() as AddressInfo).port
	}

	get liveClients(): number {
		return this.live.size
	}

	pushLive(topic: string, body: Record<string, unknown>): void {
		for (const ws of this.live) ws.send(JSON.stringify({ topic, body }))
	}

	pushBinary(frame: Buffer): void {
		for (const ws of this.live) ws.send(frame, { binary: true })
	}

	commands(topic: string): Sent[] {
		return this.received.filter((r) => r.topic === topic)
	}

	close(): Promise<void> {
		for (const ws of this.server.clients) ws.terminate()
		this.onLive = []
		return new Promise((resolve) => this.server.close(() => resolve()))
	}
}

/** Poll until a condition holds, for state that arrives over a socket. */
export async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
	const start = Date.now()
	while (!check()) {
		if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting')
		await new Promise((r) => setTimeout(r, 20))
	}
}
