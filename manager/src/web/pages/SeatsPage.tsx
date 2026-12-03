import { useEffect, useMemo, useState } from 'react'
import type { RaceControlScheme, Seat } from '../../shared/types'
import { duplicateIps, fillFromPattern } from '../../shared/seats'
import { api, errorMessage } from '../api'
import type { LiveState } from '../live'

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const validIp = (v: string): boolean => v === '' || (IPV4.test(v) && v.split('.').every((p) => Number(p) <= 255))
const nextId = (items: Array<{ id: number }>): number => Math.max(0, ...items.map((i) => i.id)) + 1

const RemoveIcon = () => (
	<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden>
		<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
	</svg>
)

/** The race control seat table: one row per seat, one address per session. */
export function SeatsPage({ live }: { live: LiveState }) {
	const saved = live.settings!.raceControl
	const [form, setForm] = useState<RaceControlScheme>(saved)
	const [error, setError] = useState('')
	const [message, setMessage] = useState('')
	const dirty = JSON.stringify(form) !== JSON.stringify(saved)

	// Take server updates unless there are unsaved edits here.
	useEffect(() => {
		if (!dirty) setForm(saved)
	}, [saved])

	const duplicates = useMemo(() => new Set(duplicateIps(form).map((d) => d.ip)), [form])

	/** Panel names per seat, and the address each connected one answered on. */
	const usage = useMemo(() => {
		const map = new Map<number, Array<{ name: string; host: string }>>()
		for (const p of live.panels) {
			if (p.target.mode !== 'raceControl') continue
			const s = live.status[p.id]
			const host = s?.link === 'connected' ? s.host : ''
			map.set(p.target.seat, [...(map.get(p.target.seat) ?? []), { name: p.name, host }])
		}
		return map
	}, [live.panels, live.status])

	const setSeat = (id: number, patch: Partial<Seat>): void =>
		setForm((f) => ({ ...f, seats: f.seats.map((s) => (s.id === id ? { ...s, ...patch } : s)) }))

	const setIp = (seat: Seat, session: number, value: string): void =>
		setSeat(seat.id, { ips: { ...seat.ips, [String(session)]: value.trim() } })

	const removeSession = (id: number): void =>
		setForm((f) => ({
			...f,
			sessions: f.sessions.filter((s) => s.id !== id),
			seats: f.seats.map((seat) => {
				const ips = { ...seat.ips }
				delete ips[String(id)]
				return { ...seat, ips }
			}),
		}))

	const addSession = (): void =>
		setForm((f) => {
			const id = nextId(f.sessions)
			return { ...f, sessions: [...f.sessions, { id, label: `Session ${id}` }] }
		})

	const addSeat = (): void =>
		setForm((f) => {
			const id = nextId(f.seats)
			return { ...f, seats: [...f.seats, { id, label: `Seat ${id}`, ips: {} }] }
		})

	const save = async (): Promise<void> => {
		setError('')
		setMessage('')
		try {
			await api.saveSeats(form)
			setMessage('Saved')
		} catch (err) {
			setError(errorMessage(err))
		}
	}

	const invalid = form.seats.some((seat) => Object.values(seat.ips).some((ip) => !validIp(ip)))

	return (
		<main className="page seats-page">
			<header className="page-head">
				<h1>Seats</h1>
				<div className="row">
					{message && !dirty && <span className="ok-text">{message}</span>}
					{dirty && (
						<button className="ghost" onClick={() => setForm(saved)}>
							Discard
						</button>
					)}
					<button className="primary" disabled={!dirty || invalid} onClick={save}>
						Save
					</button>
				</div>
			</header>
			{error && <p className="field-error">{error}</p>}

			<div className="seat-table-wrap">
				<table className="seat-table">
					<thead>
						<tr>
							<th className="seat-col">Seat</th>
							{form.sessions.map((session) => (
								<th key={session.id}>
									<div className="session-head">
										<input
											aria-label={`Name of session ${session.id}`}
											value={session.label}
											onChange={(e) =>
												setForm((f) => ({
													...f,
													sessions: f.sessions.map((s) => (s.id === session.id ? { ...s, label: e.target.value } : s)),
												}))
											}
										/>
										<button
											className="ghost icon small"
											aria-label={`Remove ${session.label}`}
											disabled={form.sessions.length === 1}
											onClick={() => removeSession(session.id)}
										>
											<RemoveIcon />
										</button>
									</div>
								</th>
							))}
							<th className="add-col">
								<button className="ghost small" onClick={addSession}>
									Add session
								</button>
							</th>
						</tr>
					</thead>
					<tbody>
						{form.seats.map((seat) => {
							const used = usage.get(seat.id) ?? []
							const liveHosts = new Set(used.map((u) => u.host).filter(Boolean))
							return (
								<tr key={seat.id}>
									<td className="seat-col">
										<input
											aria-label={`Name of seat ${seat.id}`}
											value={seat.label}
											onChange={(e) => setSeat(seat.id, { label: e.target.value })}
										/>
										{used.length > 0 && <span className="seat-panels">{used.map((u) => u.name).join(', ')}</span>}
									</td>
									{form.sessions.map((session) => {
										const ip = seat.ips[String(session.id)] ?? ''
										const state = !validIp(ip) ? 'invalid' : duplicates.has(ip) ? 'duplicate' : liveHosts.has(ip) ? 'live' : ''
										return (
											<td key={session.id} className={`ip-cell ${state}`}>
												<input
													className="mono"
													aria-label={`${seat.label}, ${session.label}`}
													aria-invalid={state === 'invalid' || state === 'duplicate'}
													title={state === 'duplicate' ? 'Used more than once' : state === 'live' ? 'Answering now' : undefined}
													value={ip}
													onChange={(e) => setIp(seat, session.id, e.target.value)}
												/>
											</td>
										)
									})}
									<td className="add-col">
										<button
											className="ghost icon small"
											aria-label={`Remove ${seat.label}`}
											disabled={used.length > 0}
											title={used.length > 0 ? `Used by ${used.map((u) => u.name).join(', ')}` : undefined}
											onClick={() => setForm((f) => ({ ...f, seats: f.seats.filter((s) => s.id !== seat.id) }))}
										>
											<RemoveIcon />
										</button>
									</td>
								</tr>
							)
						})}
					</tbody>
				</table>
			</div>
			<button className="ghost small add-seat" onClick={addSeat}>
				Add seat
			</button>

			<details className="pattern">
				<summary>Fill from pattern</summary>
				<div className="row tight">
					<label className="pattern-field">
						Subnet
						<input
							className="mono"
							value={form.pattern.subnet}
							onChange={(e) => setForm((f) => ({ ...f, pattern: { ...f.pattern, subnet: e.target.value } }))}
						/>
					</label>
					<label className="pattern-field">
						First seat base
						<input
							className="mono"
							type="number"
							value={form.pattern.base}
							onChange={(e) => setForm((f) => ({ ...f, pattern: { ...f.pattern, base: Number(e.target.value) } }))}
						/>
					</label>
					<label className="pattern-field">
						Step per seat
						<input
							className="mono"
							type="number"
							value={form.pattern.stride}
							onChange={(e) => setForm((f) => ({ ...f, pattern: { ...f.pattern, stride: Number(e.target.value) } }))}
						/>
					</label>
					<button onClick={() => setForm((f) => ({ ...f, seats: fillFromPattern(f) }))}>Fill all</button>
				</div>
			</details>
		</main>
	)
}
