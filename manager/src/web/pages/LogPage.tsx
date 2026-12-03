import { useState } from 'react'
import type { LiveState } from '../live'

const time = (at: number): string => new Date(at).toTimeString().slice(0, 8)

export function LogPage({ live }: { live: LiveState }) {
	const [problemsOnly, setProblemsOnly] = useState(false)
	const entries = [...live.log].reverse().filter((e) => !problemsOnly || e.level !== 'info')
	return (
		<main className="page log-page">
			<header className="page-head">
				<h1>Log</h1>
				<label className="inline">
					<input type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} />
					Problems only
				</label>
			</header>
			<ol className="log">
				{entries.map((e, i) => (
					<li key={`${e.at}-${i}`} className={e.level}>
						<time className="mono">{time(e.at)}</time>
						<span className="source">{e.source}</span>
						<span className="message">{e.message}</span>
					</li>
				))}
			</ol>
		</main>
	)
}
