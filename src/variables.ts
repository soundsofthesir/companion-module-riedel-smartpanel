import { CompanionVariableDefinition, CompanionVariableValues } from '@companion-module/base'
import { variablePrefix, panelLabel, MASTER_PANEL } from './panels.js'
import { BOOTSTRAP_INTERFACES, hasIpVariable, interfaceVariableId, isMediaInterface } from './interfaces.js'
import { RACE_CONTROL_POSITIONS, positionVariablePrefix } from './racecontrol.js'

/**
 * One reading per interface the panel actually reported. Generated rather than
 * listed, so a panel with more media ports than an RSP-1232HL gets its full set
 * with no change here - see the discovery note in interfaces.ts.
 */
function getNetworkVariableDefinitions(interfaces: string[]): CompanionVariableDefinition[] {
	const defs: CompanionVariableDefinition[] = []
	for (const id of interfaces) {
		if (hasIpVariable(id)) defs.push({ name: `${id} IP Address`, variableId: interfaceVariableId(id, 'ip') })
		defs.push({ name: `${id} MAC Address`, variableId: interfaceVariableId(id, 'mac_address') })
		defs.push({ name: `${id} Link Status`, variableId: interfaceVariableId(id, 'link_status') })
		if (isMediaInterface(id)) {
			defs.push({ name: `${id} Speed`, variableId: interfaceVariableId(id, 'speed') })
			defs.push({ name: `${id} External Port`, variableId: interfaceVariableId(id, 'external_port') })
		}
	}
	return defs
}

/**
 * Resolved address and session per race control position. Always defined, so a
 * button can reference them whether or not race control addressing is in use.
 */
function getRaceControlVariableDefinitions(): CompanionVariableDefinition[] {
	const defs: CompanionVariableDefinition[] = []
	for (const position of RACE_CONTROL_POSITIONS) {
		const prefix = positionVariablePrefix(position.id)
		defs.push({ name: `${position.label}: resolved IP`, variableId: `${prefix}ip` })
		defs.push({ name: `${position.label}: online session`, variableId: `${prefix}session` })
	}
	// The session THIS connection latched onto, when it follows a position.
	defs.push({ name: 'Followed Session', variableId: 'followed_session' })
	// Whether key events are actually flowing - the main connection status does
	// not cover this, so without it a dead key monitor is invisible.
	defs.push({ name: 'Key Monitor (live-view) Status', variableId: 'key_monitor_status' })
	return defs
}

/** Starting value for every reading of one interface, before anything is fetched. */
export function getInterfaceDefaultValues(interfaces: string[]): CompanionVariableValues {
	const values: CompanionVariableValues = {}
	for (const id of interfaces) {
		if (hasIpVariable(id)) values[interfaceVariableId(id, 'ip')] = 'Unknown'
		values[interfaceVariableId(id, 'mac_address')] = 'Unknown'
		values[interfaceVariableId(id, 'link_status')] = 'Unknown'
		if (isMediaInterface(id)) {
			values[interfaceVariableId(id, 'speed')] = 'Unknown'
			values[interfaceVariableId(id, 'external_port')] = 'Unknown'
		}
	}
	return values
}

/**
 * Variable definitions. `panels` lists the panels to expose key state for -
 * the master alone until expansion panels are discovered, then one set per panel.
 * The master's names are unprefixed so existing buttons keep working.
 */
export function getVariableDefinitions(
	panels: number[] = [MASTER_PANEL],
	interfaces: string[] = BOOTSTRAP_INTERFACES,
): CompanionVariableDefinition[] {
	const defs: CompanionVariableDefinition[] = [
		{
			name: 'Connection Status',
			variableId: 'connection_status',
		},
		...getNetworkVariableDefinitions(interfaces),
		...getRaceControlVariableDefinitions(),
		{
			name: 'Device Name',
			variableId: 'device_name',
		},
		{
			name: 'Firmware Version',
			variableId: 'firmware_version',
		},
		{
			name: 'Headset A Connector Type',
			variableId: 'headset_a_connector_type',
		},
		{
			name: 'Headset B Connector Type',
			variableId: 'headset_b_connector_type',
		},
		{
			name: 'Panel Type',
			variableId: 'panel_type',
		},
		{
			name: 'Serial Number',
			variableId: 'serial_number',
		},
		{
			name: 'MAC Address',
			variableId: 'mac_address',
		},
		{
			name: 'Identify Enabled',
			variableId: 'identify_enabled',
		},
		{
			name: 'Artist Connection Status',
			variableId: 'artist_connection_status',
		},
		{
			name: 'Artist Name',
			variableId: 'artist_name',
		},
		{
			name: 'Health Status',
			variableId: 'health_status',
		},
		{
			name: 'Alarm Count',
			variableId: 'alarm_count',
		},
		{
			name: 'PTP Status',
			variableId: 'ptp_status',
		},
		{
			name: 'PTP Time Transmitter (Master Clock)',
			variableId: 'ptp_master',
		},
		{
			name: 'PTP Domain',
			variableId: 'ptp_domain',
		},
		{
			name: 'PTP Hybrid Mode',
			variableId: 'ptp_hybrid_mode',
		},
		{
			name: 'PTP Time Receiver Only',
			variableId: 'ptp_receiver_only',
		},
		{
			name: 'Control Panel Enabled',
			variableId: 'control_panel_enabled',
		},
		{
			name: 'NMOS Enabled',
			variableId: 'nmos_enabled',
		},
		{
			name: 'NMOS Status',
			variableId: 'nmos_status',
		},
		{
			name: 'Identify Status',
			variableId: 'identify_status',
		},
		// Key-press monitoring (from the /live-view connection). Key numbers are 1-based.
		{
			name: 'Last Lever Key (most recent lever event, 1-based)',
			variableId: 'last_lever_key',
		},
		{
			name: 'Last Lever State (Up / Down / Released)',
			variableId: 'last_lever_state',
		},
		{
			name: 'Last Lever Panel (0 = master, 1-4 = expansion)',
			variableId: 'last_lever_panel',
		},
		{
			name: 'Last Button Key (most recent encoder-push event, 1-based)',
			variableId: 'last_button_key',
		},
		{
			name: 'Last Button State (Pressed / Released)',
			variableId: 'last_button_state',
		},
		{
			name: 'Last Button Panel (0 = master, 1-4 = expansion)',
			variableId: 'last_button_panel',
		},
		{
			name: 'Mute Snapshot: stored slot names',
			variableId: 'mute_snapshot_slots',
		},
		{
			name: 'Mute Snapshot: most recently captured slot',
			variableId: 'mute_snapshot_last',
		},
		{
			name: 'Mute Snapshot: keys that were muted in that snapshot',
			variableId: 'mute_snapshot_last_muted',
		},
		{
			name: 'Mute Snapshot: number of keys captured',
			variableId: 'mute_snapshot_last_size',
		},
		{
			name: 'Panels Detected (comma-separated panel ids)',
			variableId: 'panels',
		},
		{
			name: 'Panel Count (master + attached expansion panels)',
			variableId: 'panel_count',
		},
		{
			name: 'Last Rotary Key (most recent encoder turn, 1-based)',
			variableId: 'last_rotary_key',
		},
		{
			name: 'Last Rotary Steps (+ up / - down)',
			variableId: 'last_rotary_steps',
		},
		{
			name: 'Last Rotary Panel (0 = master, 1-4 = expansion)',
			variableId: 'last_rotary_panel',
		},
	]
	// Per-key mute state and volume, decoded from the rendered key displays, for
	// every known panel. Empty string until the state is known (monitoring off, or
	// key not on the currently displayed shift page).
	for (const panelId of panels) {
		const prefix = variablePrefix(panelId)
		const label = panelLabel(panelId)
		defs.push({
			name: `${label}: Muted Keys (comma-separated key numbers)`,
			variableId: `${prefix}muted_keys`,
		})
		defs.push({ name: `${label}: Muted Key Count`, variableId: `${prefix}muted_count` })
		defs.push({
			name: `${label}: Key Volumes (key:percent, comma-separated)`,
			variableId: `${prefix}volume_levels`,
		})
		for (let key = 1; key <= 32; key++) {
			defs.push({
				name: `${label}: Key ${key} Muted (true/false)`,
				variableId: `${prefix}key_${key}_muted`,
			})
			// Volume comes from the same decoded frames. Empty for an unassigned key,
			// which draws no volume bar at all.
			defs.push({
				name: `${label}: Key ${key} Volume (0-100, empty if unassigned)`,
				variableId: `${prefix}key_${key}_volume`,
			})
		}
	}
	return defs
}

export function getDefaultVariableValues(): CompanionVariableValues {
	const values: CompanionVariableValues = {
		connection_status: 'Disconnected',
		device_name: 'Unknown',
		firmware_version: 'Unknown',
		headset_a_connector_type: 'Unknown',
		headset_b_connector_type: 'Unknown',
		panel_type: 'Unknown',
		serial_number: 'Unknown',
		mac_address: 'Unknown',
		identify_enabled: 'Unknown',
		health_status: 'Unknown',
		alarm_count: '0',
		ptp_status: 'Unknown',
		ptp_master: 'Unknown',
		ptp_domain: 'Unknown',
		ptp_hybrid_mode: 'Unknown',
		ptp_receiver_only: 'Unknown',
		control_panel_enabled: 'Unknown',
		nmos_enabled: 'Unknown',
		nmos_status: 'Unknown',
		identify_status: 'Unknown',
		last_lever_key: '',
		last_lever_state: '',
		last_lever_panel: '',
		last_button_key: '',
		last_button_state: '',
		last_button_panel: '',
		mute_snapshot_slots: '',
		mute_snapshot_last: '',
		mute_snapshot_last_muted: '',
		mute_snapshot_last_size: '0',
		last_rotary_key: '',
		last_rotary_steps: '',
		last_rotary_panel: '',
		panels: '0',
		panel_count: '1',
	}
	// Every declared reading starts "Unknown" so a button never renders blank
	// while the first fetch is in flight.
	Object.assign(values, getInterfaceDefaultValues(BOOTSTRAP_INTERFACES))
	for (const position of RACE_CONTROL_POSITIONS) {
		const prefix = positionVariablePrefix(position.id)
		values[`${prefix}ip`] = ''
		values[`${prefix}session`] = 'Unknown'
	}
	values['followed_session'] = 'Unknown'
	values['key_monitor_status'] = 'Off'
	for (const panelId of [0, 1, 2, 3, 4]) {
		const prefix = variablePrefix(panelId)
		values[`${prefix}muted_keys`] = ''
		values[`${prefix}muted_count`] = '0'
		values[`${prefix}volume_levels`] = ''
		for (let key = 1; key <= 32; key++) {
			values[`${prefix}key_${key}_muted`] = ''
			values[`${prefix}key_${key}_volume`] = ''
		}
	}
	return values
}
