import { useEffect, useState } from 'react'
import { api, errorMessage, type SettingsInput } from '../api'
import type { LiveState } from '../live'
import { Field } from '../components/Dialog'

type Labels = Array<{ id: number; label: string }>

/** "1 = Name" per line, so a list of sessions or seats is edited as plain text. */
const toLines = (labels: Labels): string => labels.map((l) => `${l.id} = ${l.label}`).join('\n')
const fromLines = (text: string): Labels =>
	text
		.split('\n')
		.map((line) => /^\s*(\d+)\s*=\s*(.+?)\s*$/.exec(line))
		.filter((m): m is RegExpExecArray => m !== null)
		.map((m) => ({ id: Number(m[1]), label: m[2] }))

export function SettingsPage({ live }: { live: LiveState }) {
	const current = live.settings!
	const [form, setForm] = useState<SettingsInput>(() => strip(current))
	const [sessions, setSessions] = useState(toLines(current.raceControl.sessions))
	const [positions, setPositions] = useState(toLines(current.raceControl.positions))
	const [password, setPassword] = useState('')
	const [message, setMessage] = useState('')
	const [error, setError] = useState('')

	useEffect(() => {
		setForm(strip(current))
		setSessions(toLines(current.raceControl.sessions))
		setPositions(toLines(current.raceControl.positions))
	}, [current])

	const rc = form.raceControl
	const setRc = (patch: Partial<SettingsInput['raceControl']>): void =>
		setForm((f) => ({ ...f, raceControl: { ...f.raceControl, ...patch } }))

	const save = async (): Promise<void> => {
		setError('')
		setMessage('')
		try {
			await api.saveSettings({
				...form,
				raceControl: { ...form.raceControl, sessions: fromLines(sessions), positions: fromLines(positions) },
			})
			setMessage('Saved')
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	const savePassword = async (value: string): Promise<void> => {
		setError('')
		setMessage('')
		try {
			await api.setPassword(value)
			setPassword('')
			setMessage(value ? 'Password set' : 'Password removed')
			// Changing the password ends every session, including this one.
			if (value) await api.login(value)
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	return (
		<main className="page settings-page">
			<header className="page-head">
				<h1>Settings</h1>
				<div className="row">
					{message && <span className="ok-text">{message}</span>}
					<button className="primary" onClick={save}>
						Save
					</button>
				</div>
			</header>
			{error && <p className="field-error">{error}</p>}

			<section className="settings-section">
				<h2>Companion</h2>
				<div className="form-grid">
					<Field label="HTTP API" htmlFor="s-cmp">
						<input
							id="s-cmp"
							className="mono"
							value={form.companionUrl}
							onChange={(e) => setForm({ ...form, companionUrl: e.target.value })}
						/>
					</Field>
				</div>
			</section>

			<section className="settings-section">
				<h2>Artist (RRCS)</h2>
				<div className="form-grid">
					<Field label="Host" htmlFor="s-rrcs">
						<input
							id="s-rrcs"
							className="mono"
							value={form.rrcs.host}
							onChange={(e) => setForm({ ...form, rrcs: { ...form.rrcs, host: e.target.value } })}
						/>
					</Field>
					<Field label="Port" htmlFor="s-rrcs-port">
						<input
							id="s-rrcs-port"
							className="mono"
							type="number"
							value={form.rrcs.port}
							onChange={(e) => setForm({ ...form, rrcs: { ...form.rrcs, port: Number(e.target.value) } })}
						/>
					</Field>
				</div>
			</section>

			<section className="settings-section">
				<h2>Race control</h2>
				<div className="form-grid three">
					<Field label="Subnet" htmlFor="s-sub">
						<input id="s-sub" className="mono" value={rc.subnet} onChange={(e) => setRc({ subnet: e.target.value })} />
					</Field>
					<Field label="Base" htmlFor="s-base">
						<input
							id="s-base"
							className="mono"
							type="number"
							value={rc.base}
							onChange={(e) => setRc({ base: Number(e.target.value) })}
						/>
					</Field>
					<Field label="Addresses per seat" htmlFor="s-stride">
						<input
							id="s-stride"
							className="mono"
							type="number"
							value={rc.stride}
							onChange={(e) => setRc({ stride: Number(e.target.value) })}
						/>
					</Field>
				</div>
				<div className="form-grid">
					<Field label="Sessions" htmlFor="s-sessions">
						<textarea id="s-sessions" className="mono" rows={6} value={sessions} onChange={(e) => setSessions(e.target.value)} />
					</Field>
					<Field label="Seats" htmlFor="s-seats">
						<textarea id="s-seats" className="mono" rows={6} value={positions} onChange={(e) => setPositions(e.target.value)} />
					</Field>
				</div>
			</section>

			<section className="settings-section">
				<h2>Password</h2>
				<div className="row tight">
					<input
						type="password"
						aria-label="New password"
						placeholder={current.hasPassword ? 'New password' : 'Set a password'}
						value={password}
						onChange={(e) => setPassword(e.target.value)}
					/>
					<button disabled={!password} onClick={() => savePassword(password)}>
						Set
					</button>
					{current.hasPassword && (
						<button className="ghost danger-text" onClick={() => savePassword('')}>
							Remove
						</button>
					)}
				</div>
			</section>
		</main>
	)
}

function strip(s: NonNullable<LiveState['settings']>): SettingsInput {
	const { hasPassword: _unused, ...rest } = s
	return rest
}
