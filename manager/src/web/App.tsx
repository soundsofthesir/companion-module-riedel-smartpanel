import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { useLive } from './live'
import { useRoute, navigate } from './route'
import { Login } from './pages/Login'
import { PanelsPage } from './pages/PanelsPage'
import { VariablesPage } from './pages/VariablesPage'
import { LogPage } from './pages/LogPage'
import { SettingsPage } from './pages/SettingsPage'
import { SeatsPage } from './pages/SeatsPage'

type Auth = 'checking' | 'login' | 'in'

const NAV = [
	{ id: 'panels', label: 'Panels' },
	{ id: 'seats', label: 'Seats' },
	{ id: 'variables', label: 'Variables' },
	{ id: 'log', label: 'Log' },
	{ id: 'settings', label: 'Settings' },
]

export function App() {
	const [auth, setAuth] = useState<Auth>('checking')
	const route = useRoute()
	const onUnauthorised = useCallback(() => setAuth('login'), [])
	const live = useLive(auth === 'in', onUnauthorised)

	useEffect(() => {
		api
			.session()
			.then((s) => setAuth(s.authenticated ? 'in' : 'login'))
			.catch(() => setAuth('in'))
	}, [])

	if (auth === 'checking') return null
	if (auth === 'login') return <Login onDone={() => setAuth('in')} />

	const connected = Object.values(live.status).filter((s) => s.link === 'connected').length
	const enabled = live.panels.filter((p) => p.enabled).length
	const warnings = live.log.filter((e) => e.level !== 'info' && Date.now() - e.at < 5 * 60_000).length

	return (
		<div className="shell">
			<header className="topbar">
				<div className="brand">
					<span className="brand-mark" aria-hidden />
					Panel Manager
				</div>
				<nav aria-label="Main">
					{NAV.map((n) => (
						<a
							key={n.id}
							href={`#/${n.id}`}
							className={route.page === n.id ? 'active' : ''}
							aria-current={route.page === n.id ? 'page' : undefined}
						>
							{n.label}
							{n.id === 'log' && warnings > 0 && <span className="count warn">{warnings}</span>}
						</a>
					))}
				</nav>
				<div className="topbar-status">
					{live.ready && (
						<span className="mono" title="Panels connected / enabled">
							{connected}/{enabled}
						</span>
					)}
					<span className={`dot ${live.online ? 'ok' : 'bad'}`} title={live.online ? 'Live' : 'Server unreachable'} />
					{live.settings?.hasPassword && (
						<button className="ghost small" onClick={() => api.logout().then(() => setAuth('login'))}>
							Log out
						</button>
					)}
				</div>
			</header>
			{!live.ready ? (
				<main className="loading">Connecting</main>
			) : route.page === 'seats' ? (
				<SeatsPage live={live} />
			) : route.page === 'variables' ? (
				<VariablesPage live={live} />
			) : route.page === 'log' ? (
				<LogPage live={live} />
			) : route.page === 'settings' ? (
				<SettingsPage live={live} />
			) : (
				<PanelsPage live={live} selectedId={route.id} onSelect={(id) => navigate(`panels/${id}`)} />
			)}
		</div>
	)
}
