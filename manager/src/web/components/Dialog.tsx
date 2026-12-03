import { useEffect, useRef, type ReactNode } from 'react'

interface DialogProps {
	title: string
	onClose: () => void
	children: ReactNode
	footer?: ReactNode
	wide?: boolean
}

/** Modal built on the native <dialog>, so focus trapping and Escape come from the browser. */
export function Dialog({ title, onClose, children, footer, wide }: DialogProps) {
	const ref = useRef<HTMLDialogElement>(null)
	useEffect(() => {
		ref.current?.showModal()
	}, [])
	return (
		<dialog
			ref={ref}
			className={wide ? 'wide' : ''}
			onClose={onClose}
			onMouseDown={(e) => {
				if (e.target === ref.current) ref.current.close()
			}}
		>
			<header>
				<h2>{title}</h2>
				<button className="ghost icon" aria-label="Close" onClick={() => ref.current?.close()}>
					<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
						<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
					</svg>
				</button>
			</header>
			<div className="dialog-body">{children}</div>
			{footer && <footer>{footer}</footer>}
		</dialog>
	)
}

interface FieldProps {
	label: string
	htmlFor?: string
	error?: string
	children: ReactNode
}

export function Field({ label, htmlFor, error, children }: FieldProps) {
	return (
		<div className="field">
			<label htmlFor={htmlFor}>{label}</label>
			{children}
			{error && <p className="field-error">{error}</p>}
		</div>
	)
}
