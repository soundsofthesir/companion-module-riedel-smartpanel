import { useEffect, useState } from 'react'
import { api, errorMessage } from '../api'

interface RebootButtonProps {
	panelId: string
	connected: boolean
}

const CONFIRM_MS = 4000
/** Ready again after this even if the panel never dropped its link. */
const SENT_MS = 90_000

/** Reboot needs a second click, since it takes a live panel off air for about a minute. */
export function RebootButton({ panelId, connected }: RebootButtonProps) {
	const [stage, setStage] = useState<'idle' | 'confirm' | 'sent'>('idle')
	const [error, setError] = useState('')

	useEffect(() => {
		if (stage === 'idle') return
		const timer = setTimeout(() => setStage('idle'), stage === 'confirm' ? CONFIRM_MS : SENT_MS)
		return () => clearTimeout(timer)
	}, [stage])

	// The panel drops its link while it restarts; the button is ready again once it is back.
	useEffect(() => {
		if (stage === 'sent' && !connected) setStage('idle')
	}, [stage, connected])

	useEffect(() => {
		setStage('idle')
		setError('')
	}, [panelId])

	const reboot = async (): Promise<void> => {
		setError('')
		try {
			await api.rebootPanel(panelId)
			setStage('sent')
		} catch (err) {
			setError(errorMessage(err))
			setStage('idle')
		}
	}

	if (stage === 'confirm')
		return (
			<button className="danger small" onClick={reboot}>
				Reboot now
			</button>
		)
	return (
		<button
			className={`ghost small ${error ? 'danger-text' : ''}`}
			disabled={!connected || stage === 'sent'}
			title={error || undefined}
			onClick={() => setStage('confirm')}
		>
			{stage === 'sent' ? 'Rebooting' : 'Reboot'}
		</button>
	)
}
