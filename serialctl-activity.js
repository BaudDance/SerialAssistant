import process from 'node:process'
import { daemonUnavailable, getIpc, request } from './packages/serialctl/ipc.js'

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i

export function serialctlActivity() {
  function configure(server) {
    server.middlewares.use(async (req, res, next) => {
      if (req.url !== '/__serialctl/activity')
        return next()

      const { host, origin } = req.headers
      if (req.method !== 'GET' || req.headers['x-serialctl-activity'] !== '1'
        || !loopback.has(req.socket.remoteAddress) || !localHost.test(host)
        || (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
        res.statusCode = 403
        res.end()
        return
      }

      let result
      try {
        result = { state: 'ready', entries: await request(getIpc(), 'activity', {}, 1500) }
      }
      catch (error) {
        let state = 'error'
        if (process.platform !== 'win32')
          state = 'unsupported'
        else if (daemonUnavailable(error))
          state = 'waiting'
        else if (['INVALID_COMMAND', 'SESSION_NOT_FOUND'].includes(error.code))
          state = 'upgrade'
        result = { state }
      }

      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-store')
      res.end(JSON.stringify(result))
    })
  }

  return { name: 'serialctl-activity', configureServer: configure, configurePreviewServer: configure }
}
