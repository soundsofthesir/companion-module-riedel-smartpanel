import { useEffect, useState } from 'react'
import { api, errorMessage, settingsInput, type SettingsInput } from '../api'
import type { LiveState } from '../live'
import { Field } from '../components/Dialog'


export function SettingsPage({ live }: { live: LiveState }) {
	const current = live.settings!
	const [form, setForm] = useState<SettingsInput>(() => settingsInput(current))
	const [password, setPassword] = useState('')
	const [message, setMessage] = useState('')
	const [error, setError] = useState('')

	useEffect(() => {
		setForm(settingsInput(current))
	}, [current])

	const save = async (): Promise<void> => {
		setError('')
		setMessage('')
		try {
			await api.saveSettings(form)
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
