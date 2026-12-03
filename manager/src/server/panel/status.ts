/**
 * Turn replies on the panel's /websocket link into variables.
 *
 * Returns the variables to set and any follow-up requests the reply calls for
 * (a "changed" notification carries no data, so the value is fetched again).
 */

export interface StatusUpdate {
	variables: Record<string, string>
	fetch: string[]
}

/** Requests sent when the status link opens. */
export const INITIAL_FETCHES = [
	'/DeviceInfo/FetchDeviceInfo',
	'/FirmwareUpdater/FetchFirmwareVersion',
	'/Identify/FetchStatus',
	'/Intercom/FetchArtistName',
	'/Intercom/FetchArtistConnectionStatus',
	'/StatusInfo/FetchHealthStatus',
	'/StatusInfo/FetchAlarmList',
	'/Ptp/FetchPtpStatus',
]

type Body = Record<string, unknown>

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

export function parseStatusMessage(topic: string, body: Body): StatusUpdate {
	const variables: Record<string, string> = {}
	const fetch: string[] = []
	const put = (name: string, value: string | undefined): void => {
		if (value !== undefined) variables[name] = value
	}

	switch (topic) {
		case '/DeviceInfo/FetchDeviceInfoResponse': {
			put('device_name', str(body.deviceName))
			put('firmware_version', str(body.firmwareVersion))
			const info = (body.deviceInfo ?? {}) as Body
			put('panel_type', str(info.panelType))
			put('serial_number', str(info.serialNumber))
			break
		}
		case '/FirmwareUpdater/FetchFirmwareVersionResponse':
			put('firmware_version', str(body.version))
			break
		case '/Identify/FetchStatusResponse':
			if (typeof body.isEnabled === 'boolean') variables.identify = body.isEnabled ? 'on' : 'off'
			break
		case '/Identify/StatusChanged':
			fetch.push('/Identify/FetchStatus')
			break
		case '/Intercom/FetchArtistNameResponse':
			put('artist_name', str(body.artistName))
			break
		case '/Intercom/FetchArtistConnectionStatusResponse':
			put('artist_status', str(body.connectionStatus))
			break
		case '/StatusInfo/FetchHealthStatusResponse':
		case '/StatusInfo/HealthStatusChanged':
			put('health', str(body.healthStatus))
			break
		case '/StatusInfo/FetchAlarmListResponse':
			if (Array.isArray(body.alarmList)) variables.alarm_count = String(body.alarmList.length)
			break
		case '/StatusInfo/AlarmListChanged':
			fetch.push('/StatusInfo/FetchAlarmList')
			break
		case '/Ptp/FetchPtpStatusResponse':
			put('ptp_status', str(body.ptpStatus))
			put('ptp_master', str(body.timeTransmitter))
			break
		case '/Ptp/PtpStatusChanged':
			fetch.push('/Ptp/FetchPtpStatus')
			break
	}
	return { variables, fetch }
}
