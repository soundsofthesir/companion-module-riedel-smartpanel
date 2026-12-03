import { describe, expect, it } from 'vitest'
import { formatKeySpec, parseKeySpec } from '../src/server/keys.js'
import { parseStatusMessage } from '../src/server/panel/status.js'
import { decodeDisplayFrame } from '../src/server/panel/display.js'
import { raceControlIp } from '../src/server/panel/racecontrol.js'
import { DEFAULT_SETTINGS } from '../src/server/store.js'
import { displayFrame, renderDisplay } from './fake-panel.js'

describe('key specs', () => {
	it('parses ranges and drops keys a panel does not have', () => {
		expect(parseKeySpec('3, 1-2, 40, x, 5-5')).toEqual([1, 2, 3, 5])
	})

	it('formats keys back to the shortest spec', () => {
		expect(formatKeySpec([5, 1, 2, 3, 8, 9])).toBe('1-3,5,8-9')
		expect(formatKeySpec([])).toBe('')
	})
})

describe('status replies', () => {
	it('maps device info to variables', () => {
		const update = parseStatusMessage('/DeviceInfo/FetchDeviceInfoResponse', {
			deviceName: 'RC1',
			deviceInfo: { panelType: 'RSP-1232HL', serialNumber: '123' },
		})
		expect(update.variables).toEqual({ device_name: 'RC1', panel_type: 'RSP-1232HL', serial_number: '123' })
	})

	it('refetches when the panel only says something changed', () => {
		expect(parseStatusMessage('/StatusInfo/AlarmListChanged', {}).fetch).toEqual(['/StatusInfo/FetchAlarmList'])
	})
})

describe('race control addressing', () => {
	it('puts each seat in its own block of addresses', () => {
		const scheme = { ...DEFAULT_SETTINGS.raceControl, subnet: '10.1.2', base: 200, stride: 10 }
		expect(raceControlIp(scheme, 1, 3)).toBe('10.1.2.203')
		expect(raceControlIp(scheme, 5, 1)).toBe('10.1.2.241')
	})
})

describe('display decoding', () => {
	it('reads mute and volume per key on a master display', () => {
		const frame = decodeDisplayFrame(displayFrame(0, 1, renderDisplay(2, [0, 9], { 0: 0.5, 3: 0.9 })))
		expect(frame?.subPanel).toBe(0)
		const keys = frame!.keys
		expect(keys).toHaveLength(16)
		// Display 1 on a 2-row master starts at key id 16.
		expect(keys[0].keyId).toBe(16)
		expect(keys.filter((k) => k.muted).map((k) => k.keyId)).toEqual([16, 25])
		expect(keys[0].volume).toBeCloseTo(0.5, 1)
		expect(keys[3].volume).toBeCloseTo(0.9, 1)
		expect(keys[1].volume).toBeUndefined()
	})

	it('numbers expansion panel keys from a one-row display', () => {
		const frame = decodeDisplayFrame(displayFrame(2, 1, renderDisplay(1, [2], {})))
		expect(frame?.subPanel).toBe(2)
		expect(frame!.keys.map((k) => k.keyId)).toEqual([8, 9, 10, 11, 12, 13, 14, 15])
		expect(frame!.keys.find((k) => k.muted)?.keyId).toBe(10)
	})

	it('ignores the centre screen and broken frames', () => {
		expect(decodeDisplayFrame(displayFrame(0, 2, renderDisplay(1, [], {})))).toBeUndefined()
		expect(decodeDisplayFrame(Buffer.from([0, 0, 0]))).toBeUndefined()
	})
})
