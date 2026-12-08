#!/usr/bin/env -S node --experimental-strip-types --no-warnings=ExperimentalWarning
import {createTelemetryRouter} from '@devvit/analytics/server/reddit'
import {createServer, getServerPort} from '@devvit/web/server'
import express from 'express'
import {onReq} from './server.ts'

const telemetryRouter = createTelemetryRouter()

// The telemetry router parses JSON bodies for everything it sees, so only its own
// paths go through it; every other request reaches our handler with its body untouched.
const app = express()
app.use((req, res, next) => {
  if (req.url?.startsWith('/api/telemetry')) {
    telemetryRouter(req, res, next)
    return
  }
  next()
})
app.use((req, res) => {
  void onReq(req, res)
})

const server = createServer(app)
const port: number = getServerPort()

server.on('error', err => console.error(`server error; ${err.stack}`))
server.listen(port, () => console.log(`http://localhost:${port}`))
