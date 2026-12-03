import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CompanionClient } from './companion.js'
import { createHttpServer } from './http.js'
import { Logger } from './log.js'
import { PanelManager } from './manager.js'
import { Store } from './store.js'
import { VariableStore } from './variables.js'

const PORT = Number(process.env.PORT ?? 8090)
const HOST = process.env.HOST ?? '0.0.0.0'
const DATA_FILE = process.env.DATA_FILE ?? join(homedir(), '.panel-manager', 'data.json')
/** Built browser app. Bundled server lives in dist/, the app in dist/web/. */
const WEB_ROOT = process.env.WEB_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), 'web')

const log = new Logger()
const store = new Store(DATA_FILE)
const vars = new VariableStore()
const companion = new CompanionClient(() => store.get().settings.companionUrl)
const manager = new PanelManager(store, vars, log, companion)
const server = createHttpServer({ store, manager, vars, log, webRoot: WEB_ROOT })

manager.start()
server.listen(PORT, HOST, () => log.info('Server', `Listening on http://${HOST}:${PORT}, config in ${DATA_FILE}`))

const shutdown = (): void => {
	log.info('Server', 'Shutting down')
	manager.stop()
	server.close(() => process.exit(0))
	setTimeout(() => process.exit(0), 2000).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
process.on('unhandledRejection', (error) => log.error('Server', `Unhandled: ${String(error)}`))
