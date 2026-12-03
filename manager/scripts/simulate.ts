/**
 * Simulated Smart Panels for local development: each one listens on its own
 * port, reports one expansion panel and every few seconds mutes a random key,
 * moves a volume bar or flips a lever.
 *
 *   npx tsx scripts/simulate.ts 3     # three panels on ports 9101-9103
 */
import { FakePanel, displayFrame, renderDisplay } from '../test/fake-panel.js'

const count = Number(process.argv[2] ?? 2)
const TICK_MS = 1500

for (let i = 0; i < count; i++) {
	const panel = new FakePanel(9101 + i)
	const muted = new Set([2, 5])
	const volumes: Record<number, number> = { 0: 0.6, 1: 0.4, 2: 0.75, 3: 0.3, 4: 0.9, 5: 0.5, 8: 0.55, 9: 0.7 }
	const draw = (): void => {
		panel.pushBinary(displayFrame(0, 0, renderDisplay(2, [...muted].filter((k) => k < 16), volumes)))
		panel.pushBinary(displayFrame(0, 1, renderDisplay(2, [...muted].filter((k) => k >= 16).map((k) => k - 16), {})))
		panel.pushBinary(displayFrame(1, 0, renderDisplay(1, [1], { 0: 0.5, 1: 0.6 })))
	}
	setInterval(() => {
		const key = Math.floor(Math.random() * 10)
		const roll = Math.random()
		if (roll < 0.4) {
			if (muted.has(key)) muted.delete(key)
			else muted.add(key)
		} else if (roll < 0.7) {
			volumes[key] = Math.round(Math.random() * 90 + 10) / 100
		} else {
			const state = ['Up', 'Down', 'Released'][Math.floor(Math.random() * 3)]
			panel.pushLive('/LiveView/LeverStateChanged', { panelId: 0, keyId: key, leverState: state })
		}
		draw()
	}, TICK_MS)
	panel.onLiveConnect(draw)
	process.stdout.write(`Simulated panel on 127.0.0.1:${9101 + i}\n`)
}
