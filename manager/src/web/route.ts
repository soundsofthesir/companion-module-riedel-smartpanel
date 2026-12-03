import { useEffect, useState } from 'react'

export interface Route {
	page: string
	id?: string
}

function parse(): Route {
	const [page = 'panels', id] = location.hash.replace(/^#\/?/, '').split('/')
	return { page: page || 'panels', id: id || undefined }
}

/** Page and selected item, kept in the URL hash so a reload or a shared link lands in the same place. */
export function useRoute(): Route {
	const [route, setRoute] = useState(parse)
	useEffect(() => {
		const onChange = (): void => setRoute(parse())
		window.addEventListener('hashchange', onChange)
		return () => window.removeEventListener('hashchange', onChange)
	}, [])
	return route
}

export function navigate(path: string): void {
	location.hash = `#/${path}`
}
