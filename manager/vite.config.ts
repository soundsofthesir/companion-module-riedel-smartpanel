import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
	root: 'src/web',
	plugins: [react()],
	build: { outDir: '../../dist/web', emptyOutDir: true },
	server: {
		port: 5173,
		proxy: {
			'/api': 'http://localhost:8090',
			'/live': { target: 'ws://localhost:8090', ws: true },
		},
	},
	test: { root: '.', include: ['test/**/*.test.ts'] },
})
