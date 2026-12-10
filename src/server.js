import { randomUUID } from 'crypto'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cors from 'cors'
import { sendChatMessage, startChatConsumer, sendCalendarAction, startCalendarConsumer } from './kafka/chat_kafka.js'
import { registerUser, authenticateUser, changePassword, deleteAccount, setAvatar, listAvatars, verifyRegistration, ValidationError } from './auth/auth.js'

const app = express()
app.use(cors())
app.use(express.json())

const MAX_HISTORY = 100
const history = []
const privateHistories = new Map() // conversationKey -> messages
const sseClients = new Map() // res -> username
const calendarEvents = new Map() // event id -> event, rebuilt from the calendar-events topic on boot
const voiceParticipants = new Set() // usernames currently in the public voice channel

// set GIPHY_API_KEY to enable gif search.
const GIPHY_API_KEY = process.env.GIPHY_API_KEY || ''

function conversationKey(a, b) {
  return [a, b].sort().join('|')
}

// Restricts rendered/stored gif urls to Giphy's CDN so clients can't be made to embed arbitrary content.
function isGiphyUrl(url) {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && /(^|\.)giphy\.com$/.test(hostname)
  } catch {
    return false
  }
}

// images live on disk and only their url goes through Kafka, keeping messages well under Kafka's 1 MB limit
const UPLOADS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'uploads')
mkdirSync(UPLOADS_DIR, { recursive: true })
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
// SVG is deliberately not accepted since it can carry script
const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const UPLOAD_URL_PATTERN = /^\/api\/uploads\/[0-9a-f-]{36}\.(png|jpg|gif|webp)$/

// the file type is taken from its signature bytes rather than the client-supplied Content-Type
function detectImageExtension(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  const header = buf.subarray(0, 12).toString('latin1')
  if (header.startsWith('GIF87a') || header.startsWith('GIF89a')) return 'gif'
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'webp'
  return null
}


// writes to every client matching predicate; a throw means the connection is dead even though 'close' never fired (e.g. network drop)
function sendToClients(payload, predicate = () => true) {
  const deadClients = []
  for (const [res, username] of sseClients) {
    if (!predicate(username)) continue
    try {
      res.write(payload)
    } catch {
      deadClients.push(res)
    }
  }
  return deadClients
}

function pruneClients(deadClients) {
  if (!deadClients.length) return
  for (const res of deadClients) sseClients.delete(res)
  broadcastPresence()
  pruneVoiceParticipants()
}

function trimmedString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function voiceParticipantsPayload() {
  return `event: voice-participants\ndata: ${JSON.stringify([...voiceParticipants].sort())}\n\n`
}

function avatarsPayload() {
  return `event: avatars\ndata: ${JSON.stringify(listAvatars())}\n\n`
}

function broadcastAvatars() {
  pruneClients(sendToClients(avatarsPayload()))
}

function broadcastVoiceParticipants() {
  pruneClients(sendToClients(voiceParticipantsPayload()))
}

// a participant without any open stream can no longer receive signaling, so drop them from voice
function pruneVoiceParticipants() {
  const connected = new Set(sseClients.values())
  let changed = false
  for (const name of voiceParticipants) {
    if (!connected.has(name)) {
      voiceParticipants.delete(name)
      changed = true
    }
  }
  if (changed) broadcastVoiceParticipants()
}

// applies one action from the calendar-events topic; unknown or stale actions are ignored
function applyCalendarAction(action) {
  if (action.type === 'created') {
    calendarEvents.set(action.event.id, { ...action.event, interested: [] })
  } else if (action.type === 'interest') {
    const event = calendarEvents.get(action.eventId)
    if (!event) return
    const others = event.interested.filter((name) => name !== action.user)
    event.interested = action.interested ? [...others, action.user] : others
  } else if (action.type === 'cancelled') {
    calendarEvents.delete(action.eventId)
  } else {
    return
  }
  broadcastCalendarEvents()
}

function calendarEventsPayload() {
  const events = [...calendarEvents.values()].sort((a, b) => a.startsAt - b.startsAt)
  return `event: calendar-events\ndata: ${JSON.stringify(events)}\n\n`
}

function broadcastCalendarEvents() {
  pruneClients(sendToClients(calendarEventsPayload()))
}

function broadcast(message) {
  if (message.to) {
    const key = conversationKey(message.user, message.to)
    const convo = privateHistories.get(key) ?? []
    convo.push(message)
    if (convo.length > MAX_HISTORY) convo.shift()
    privateHistories.set(key, convo)
  } else {
    history.push(message)
    if (history.length > MAX_HISTORY) history.shift()
  }

  // private messages are only delivered to the sender and the recipient
  const deadClients = sendToClients(
    `data: ${JSON.stringify(message)}\n\n`,
    (username) => !message.to || username === message.to || username === message.user
  )
  pruneClients(deadClients)
}

function broadcastPresence() {
  const users = [...new Set(sseClients.values())].sort()
  const deadClients = sendToClients(`event: presence\ndata: ${JSON.stringify(users)}\n\n`)
  pruneClients(deadClients)
}

// Node keeps SSE sockets open indefinitely (no inactivity timeout), so a client that vanishes without a
// clean TCP close (sleep, dropped wifi, killed proxy) would otherwise stay "online" forever; pinging
// periodically surfaces the write failure so the dead client gets pruned and presence stays accurate.
const PRESENCE_HEARTBEAT_MS = 20_000
setInterval(() => pruneClients(sendToClients(': heartbeat\n\n')), PRESENCE_HEARTBEAT_MS)

app.get('/api/messages', (req, res) => {
  res.json(history)
})

app.get('/api/messages/private', (req, res) => {
  const { me, with: withUser } = req.query
  if (typeof me !== 'string' || !me.trim() || typeof withUser !== 'string' || !withUser.trim()) {
    return res.status(400).json({ error: 'me and with are required' })
  }
  const key = conversationKey(me.trim(), withUser.trim())
  res.json(privateHistories.get(key) ?? [])
})

app.get('/api/messages/stream', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  res.flushHeaders()

  const username = typeof req.query.user === 'string' && req.query.user.trim() ? req.query.user.trim() : 'anonymous'
  sseClients.set(res, username)
  broadcastPresence()
  res.write(voiceParticipantsPayload())
  res.write(avatarsPayload())
  res.write(calendarEventsPayload())

  req.on('close', () => {
    sseClients.delete(res)
    broadcastPresence()
    pruneVoiceParticipants()
  })
})

app.post('/api/voice/join', (req, res) => {
  const user = trimmedString(req.body?.user)
  if (!user) return res.status(400).json({ error: 'user is required' })
  // signaling is delivered over the chat stream, so a user without one couldn't complete a connection
  if (![...sseClients.values()].includes(user)) {
    return res.status(409).json({ error: 'chat stream must be open before joining voice' })
  }
  voiceParticipants.add(user)
  broadcastVoiceParticipants()
  res.status(204).end()
})

app.post('/api/voice/leave', (req, res) => {
  const user = trimmedString(req.body?.user)
  if (!user) return res.status(400).json({ error: 'user is required' })
  if (voiceParticipants.delete(user)) broadcastVoiceParticipants()
  res.status(204).end()
})

// relays WebRTC offers/answers/ICE candidates between participants; bypasses Kafka since signals are
// ephemeral, latency sensitive, and meaningless to replay
app.post('/api/voice/signal', (req, res) => {
  const from = trimmedString(req.body?.from)
  const to = trimmedString(req.body?.to)
  const signal = req.body?.signal
  if (!from || !to || !signal || typeof signal !== 'object') {
    return res.status(400).json({ error: 'from, to and signal are required' })
  }
  if (!voiceParticipants.has(from) || !voiceParticipants.has(to)) {
    return res.status(409).json({ error: 'both users must be in voice' })
  }
  const payload = `event: voice-signal\ndata: ${JSON.stringify({ from, signal })}\n\n`
  pruneClients(sendToClients(payload, (username) => username === to))
  res.status(204).end()
})

app.get('/api/gifs/search', async (req, res) => {
  if (!GIPHY_API_KEY) {
    return res.status(503).json({ error: 'Gif search is not configured. Set GIPHY_API_KEY on the server.' })
  }

  const query = typeof req.query.q === 'string' ? req.query.q.trim() : ''
  if (!query) return res.json([])

  try {
    const params = new URLSearchParams({ api_key: GIPHY_API_KEY, q: query, limit: '16', rating: 'pg-13' })
    const giphyRes = await fetch(`https://api.giphy.com/v1/gifs/search?${params}`)
    if (!giphyRes.ok) throw new Error(`Giphy request failed: ${giphyRes.status}`)
    const { data } = await giphyRes.json()
    const gifs = data.map((gif) => ({
      id: gif.id,
      previewUrl: gif.images.fixed_height_small?.url ?? gif.images.fixed_height.url,
      url: gif.images.fixed_height.url,
    }))
    res.json(gifs)
  } catch (err) {
    console.error('Failed to search gifs', err)
    res.status(500).json({ error: 'Failed to search gifs' })
  }
})

app.post('/api/uploads', express.raw({ type: IMAGE_MIME_TYPES, limit: MAX_IMAGE_BYTES }), async (req, res) => {
  const extension = Buffer.isBuffer(req.body) ? detectImageExtension(req.body) : null
  if (!extension) {
    return res.status(400).json({ error: 'Only PNG, JPEG, GIF and WebP images are supported' })
  }
  const filename = `${randomUUID()}.${extension}`
  try {
    await writeFile(path.join(UPLOADS_DIR, filename), req.body)
    res.status(201).json({ url: `/api/uploads/${filename}` })
  } catch (err) {
    console.error('Failed to save upload', err)
    res.status(500).json({ error: 'Failed to save image' })
  }
})

app.use(
  '/api/uploads',
  express.static(UPLOADS_DIR, {
    index: false,
    immutable: true,
    maxAge: '30d',
    setHeaders: (res) => {
      res.set('X-Content-Type-Options', 'nosniff')
      res.set('Content-Security-Policy', "default-src 'none'")
    },
  })
)

app.post('/api/messages', async (req, res) => {
  const { text, user, to, gifUrl, imageUrl } = req.body ?? {}
  const trimmedText = typeof text === 'string' ? text.trim() : ''
  const trimmedGifUrl = typeof gifUrl === 'string' ? gifUrl.trim() : ''
  const trimmedImageUrl = typeof imageUrl === 'string' ? imageUrl.trim() : ''

  if (!trimmedText && !trimmedGifUrl && !trimmedImageUrl) {
    return res.status(400).json({ error: 'text, gifUrl or imageUrl is required' })
  }
  if (trimmedGifUrl && !isGiphyUrl(trimmedGifUrl)) {
    return res.status(400).json({ error: 'invalid gifUrl' })
  }
  if (trimmedImageUrl && !UPLOAD_URL_PATTERN.test(trimmedImageUrl)) {
    return res.status(400).json({ error: 'invalid imageUrl' })
  }

  const message = {
    id: randomUUID(),
    text: trimmedText,
    user: typeof user === 'string' && user.trim() ? user.trim() : 'anonymous',
    timestamp: Date.now(),
  }
  if (trimmedGifUrl) {
    message.gifUrl = trimmedGifUrl
  }
  if (trimmedImageUrl) {
    message.imageUrl = trimmedImageUrl
  }
  if (typeof to === 'string' && to.trim()) {
    message.to = to.trim()
  }

  try {
    // message is echoed back to clients once the consumer reads it from Kafka
    await sendChatMessage(message)
    res.status(202).json(message)
  } catch (err) {
    console.error('Failed to send message', err)
    res.status(500).json({ error: 'Failed to send message' })
  }
})

app.get('/api/events', (req, res) => {
  res.json([...calendarEvents.values()].sort((a, b) => a.startsAt - b.startsAt))
})

app.post('/api/events', async (req, res) => {
  const title = trimmedString(req.body?.title)
  const description = trimmedString(req.body?.description)
  const createdBy = trimmedString(req.body?.user)
  const startsAt = req.body?.startsAt
  if (!title || !createdBy) return res.status(400).json({ error: 'title and user are required' })
  if (title.length > 100 || description.length > 1000) return res.status(400).json({ error: 'title or description too long' })
  if (!Number.isFinite(startsAt)) return res.status(400).json({ error: 'startsAt must be a timestamp' })

  const event = { id: randomUUID(), title, description, startsAt, createdBy, createdAt: Date.now() }
  try {
    // clients see the event once the consumer reads it back from Kafka
    await sendCalendarAction({ type: 'created', event })
    res.status(202).json(event)
  } catch (err) {
    console.error('Failed to create event', err)
    res.status(500).json({ error: 'Failed to create event' })
  }
})

app.post('/api/events/:id/interest', async (req, res) => {
  const user = trimmedString(req.body?.user)
  if (!user || typeof req.body?.interested !== 'boolean') {
    return res.status(400).json({ error: 'user and interested are required' })
  }
  if (!calendarEvents.has(req.params.id)) return res.status(404).json({ error: 'Event not found' })
  try {
    await sendCalendarAction({ type: 'interest', eventId: req.params.id, user, interested: req.body.interested })
    res.status(202).end()
  } catch (err) {
    console.error('Failed to update interest', err)
    res.status(500).json({ error: 'Failed to update interest' })
  }
})

app.delete('/api/events/:id', async (req, res) => {
  const user = trimmedString(req.body?.user)
  const event = calendarEvents.get(req.params.id)
  if (!event) return res.status(404).json({ error: 'Event not found' })
  if (event.createdBy !== user) return res.status(403).json({ error: 'Only the creator can cancel this event' })
  try {
    await sendCalendarAction({ type: 'cancelled', eventId: event.id, user })
    res.status(202).end()
  } catch (err) {
    console.error('Failed to cancel event', err)
    res.status(500).json({ error: 'Failed to cancel event' })
  }
})

app.post('/api/auth/register', async (req, res) => {
  try {
    const result = await registerUser(req.body ?? {})
    if (result.status === 'pending') {
      // code is included in the response to simulate email delivery since no mail provider is configured
      return res.status(202).json({ pendingVerification: true, email: result.email, code: result.code })
    }
    res.status(201).json(result.user)
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message })
    console.error('Failed to register user', err)
    res.status(500).json({ error: 'Failed to register user' })
  }
})

app.post('/api/auth/register/verify', async (req, res) => {
  try {
    const user = await verifyRegistration(req.body ?? {})
    res.status(201).json(user)
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message })
    console.error('Failed to verify registration', err)
    res.status(500).json({ error: 'Failed to verify registration' })
  }
})

app.post('/api/auth/login', async (req, res) => {
  try {
    const user = await authenticateUser(req.body ?? {})
    res.json(user)
  } catch (err) {
    if (err instanceof ValidationError) return res.status(401).json({ error: err.message })
    console.error('Failed to authenticate user', err)
    res.status(500).json({ error: 'Failed to authenticate user' })
  }
})

app.post('/api/auth/change-password', async (req, res) => {
  try {
    const user = await changePassword(req.body ?? {})
    res.json(user)
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message })
    console.error('Failed to change password', err)
    res.status(500).json({ error: 'Failed to change password' })
  }
})

app.post('/api/auth/avatar', (req, res) => {
  const avatarUrl = trimmedString(req.body?.avatarUrl)
  if (!UPLOAD_URL_PATTERN.test(avatarUrl)) {
    return res.status(400).json({ error: 'invalid avatarUrl' })
  }
  try {
    const user = setAvatar({ email: req.body?.email, avatarUrl })
    broadcastAvatars()
    res.json(user)
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message })
    console.error('Failed to set avatar', err)
    res.status(500).json({ error: 'Failed to set avatar' })
  }
})

app.post('/api/auth/delete-account', async (req, res) => {
  try {
    await deleteAccount(req.body ?? {})
    res.status(204).end()
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message })
    console.error('Failed to delete account', err)
    res.status(500).json({ error: 'Failed to delete account' })
  }
})

const PORT = process.env.PORT || 4000

app.listen(PORT, () => {
  console.log(`Chat API listening on port ${PORT}`)
})

// started separately so a down/unreachable Kafka broker doesn't block the HTTP API from serving requests
// retries with backoff since Kafka may still be starting up (e.g. right after `docker compose up`)
async function startConsumerWithRetry(name, start, onMessage, retryDelayMs = 5000) {
  try {
    await start(onMessage)
  } catch (err) {
    console.error(`Failed to start ${name} consumer, is Kafka running? Retrying in ${retryDelayMs}ms`, err)
    setTimeout(() => startConsumerWithRetry(name, start, onMessage, retryDelayMs), retryDelayMs)
  }
}

startConsumerWithRetry('chat', startChatConsumer, broadcast)
startConsumerWithRetry('calendar', startCalendarConsumer, applyCalendarAction)
