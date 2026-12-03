import { useState, type FormEvent } from 'react'
import { api, errorMessage } from '../api'

export function Login({ onDone }: { onDone: () => void }) {
	const [password, setPassword] = useState('')
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)

	const submit = async (e: FormEvent): Promise<void> => {
		e.preventDefault()
		setBusy(true)
		setError('')
		try {
			await api.login(password)
			onDone()
		} catch (err) {
			setError(errorMessage(err))
		} finally {
			setBusy(false)
		}
	}

	return (
		<main className="login">
			<form onSubmit={submit}>
				<div className="brand">
					<span className="brand-mark" aria-hidden />
					Panel Manager
				</div>
				<label htmlFor="pw">Password</label>
				<input id="pw" type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
				{error && <p className="field-error">{error}</p>}
				<button className="primary" disabled={busy || !password}>
					Log in
				</button>
			</form>
		</main>
	)
}
