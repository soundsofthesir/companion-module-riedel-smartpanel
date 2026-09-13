import type { CompanionStaticUpgradeScript } from '@companion-module/base'
import { getConfigDefaults, type DeviceConfig } from './config.js'

/**
 * Backfill config fields that did not exist when a connection was created.
 *
 * Companion applies a field's `default` only when a connection is CREATED, never
 * retroactively, and it validates fields even while `isVisible` hides them. So a
 * connection predating a field stores nothing for it, the form renders it empty
 * or 0, and if that field is a dropdown or has a minimum above 0 the connection
 * becomes impossible to save at all - including for unrelated edits.
 *
 * That is not hypothetical: a race control panel here could not be saved because
 * the rotary-gang fields added later left `gangSourceKey` at 0 against a minimum
 * of 1, on a form where those fields were hidden and so could not even be seen.
 *
 * Filling the gaps once, here, repairs every such connection on upgrade.
 */
export const fillMissingConfigDefaults: CompanionStaticUpgradeScript<DeviceConfig> = (_context, props) => {
	const existing = props.config
	if (!existing) {
		return { updatedConfig: null, updatedActions: [], updatedFeedbacks: [] }
	}

	const current = existing as unknown as Record<string, unknown>
	const missing: Record<string, unknown> = {}
	for (const [id, value] of Object.entries(getConfigDefaults())) {
		// Only ever fill a gap; a value the user has set is never overwritten.
		if (current[id] === undefined || current[id] === null) {
			missing[id] = value
		}
	}

	if (Object.keys(missing).length === 0) {
		return { updatedConfig: null, updatedActions: [], updatedFeedbacks: [] }
	}

	return {
		updatedConfig: { ...existing, ...missing },
		updatedActions: [],
		updatedFeedbacks: [],
	}
}

/** Ordered upgrade scripts. Append only - Companion records how far it has run. */
export const upgradeScripts: CompanionStaticUpgradeScript<DeviceConfig>[] = [fillMissingConfigDefaults]
