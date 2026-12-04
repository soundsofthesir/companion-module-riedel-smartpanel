import { describe, expect, it } from 'vitest'
import { applyAddress, applyPort, isIpv4, maskToPrefix } from '../src/server/panel/network.js'

const settings = {
	networkInterfaceSettings: [
		{
			interfaceId: 'Media1',
			dhcpActive: true,
			ipv4Settings: { ipAddress: '10.0.0.5', prefixLength: 24, defaultGateway: '10.0.0.1' },
		},
	],
}

describe('network edits', () => {
	it('reads masks as prefix lengths and refuses masks with gaps', () => {
		expect(maskToPrefix('255.255.255.0')).toBe(24)
		expect(maskToPrefix('255.255.255.255')).toBe(32)
		expect(maskToPrefix('0.0.0.0')).toBe(0)
		expect(() => maskToPrefix('255.0.255.0')).toThrow('not a subnet mask')
		expect(isIpv4('10.0.0.256')).toBe(false)
	})

	it('sets a static address, keeping blank fields and the input unchanged', () => {
		const out = applyAddress(settings, {
			interfaceId: 'Media1',
			dhcp: false,
			ip: '10.0.0.9',
			mask: '',
			gateway: '',
		}) as typeof settings
		expect(out.networkInterfaceSettings[0]).toEqual({
			interfaceId: 'Media1',
			dhcpActive: false,
			ipv4Settings: { ipAddress: '10.0.0.9', prefixLength: 24, defaultGateway: '10.0.0.1' },
		})
		expect(settings.networkInterfaceSettings[0].ipv4Settings.ipAddress).toBe('10.0.0.5')
	})

	it('refuses a bad address and an unknown interface', () => {
		expect(() =>
			applyAddress(settings, { interfaceId: 'Media1', dhcp: false, ip: '10.0.0', mask: '', gateway: '' }),
		).toThrow('not an IPv4 address')
		expect(() => applyAddress(settings, { interfaceId: 'Config1', dhcp: true, ip: '', mask: '', gateway: '' })).toThrow(
			'panel has no Config1; it has Media1',
		)
	})

	it('moves one media port and refuses unknown ports', () => {
		expect(applyPort({ media1ExternalPort: 'ETH1', media1Speed: 'Auto' }, 'Media1', 'ETH3')).toEqual({
			media1ExternalPort: 'ETH3',
			media1Speed: 'Auto',
		})
		expect(() => applyPort({ media1ExternalPort: 'ETH1' }, 'Media1', 'ETH9')).toThrow('not a port')
		expect(() => applyPort({ media1ExternalPort: 'ETH1' }, 'Media2', 'ETH1')).toThrow(
			'panel has no Media2; it has Media1',
		)
	})
})
