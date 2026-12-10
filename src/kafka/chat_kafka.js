import { randomUUID } from 'node:crypto'
import { Kafka } from 'kafkajs'

export const CHAT_TOPIC = 'chat-messages'
export const EVENTS_TOPIC = 'calendar-events'

const kafka = new Kafka({
  clientId: 'chat-app',
  brokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
})

const producer = kafka.producer()
let producerConnected = false
const topicReady = new Map() // topic -> promise

// broker has topic auto-creation disabled, so the topic must exist before producing/consuming
function ensureTopicExists(topic) {
  if (!topicReady.has(topic)) {
    const ready = (async () => {
      const admin = kafka.admin()
      await admin.connect()
      try {
        const topics = await admin.listTopics()
        if (!topics.includes(topic)) {
          await admin.createTopics({ topics: [{ topic, numPartitions: 1 }] })
        }
      } finally {
        await admin.disconnect()
      }
    })().catch((err) => {
      // don't cache a failed attempt (e.g. broker not ready yet) - allow the next call to retry
      topicReady.delete(topic)
      throw err
    })
    topicReady.set(topic, ready)
  }
  return topicReady.get(topic)
}

export async function connectProducer(topic = CHAT_TOPIC) {
  await ensureTopicExists(topic)
  if (!producerConnected) {
    await producer.connect()
    producerConnected = true
  }
}

export async function disconnectProducer() {
  if (producerConnected) {
    await producer.disconnect()
    producerConnected = false
  }
}

async function sendToTopic(topic, message, key) {
  await connectProducer(topic)
  await producer.send({
    topic,
    messages: [{ key, value: JSON.stringify(message) }],
  })
}

export function sendChatMessage(message) {
  return sendToTopic(CHAT_TOPIC, message)
}

// calendar events are an action log keyed by event id, so all actions for one event stay ordered
export function sendCalendarAction(action) {
  return sendToTopic(EVENTS_TOPIC, action, action.eventId ?? action.event?.id)
}

// resolves once subscribed; onMessage fires for every message read from the topic
async function startConsumer(topic, groupPrefix, onMessage) {
  await ensureTopicExists(topic)
  // unique group id per boot so fromBeginning always replays full persisted history into the in-memory cache
  const consumer = kafka.consumer({ groupId: `${groupPrefix}-${randomUUID()}` })
  await consumer.connect()
  await consumer.subscribe({ topic, fromBeginning: true })
  await consumer.run({
    eachMessage: async ({ message }) => {
      try {
        onMessage(JSON.parse(message.value.toString()))
      } catch (err) {
        console.error(`Failed to handle message from ${topic}`, err)
      }
    },
  })
  return consumer
}

export function startChatConsumer(onMessage) {
  return startConsumer(CHAT_TOPIC, 'chat-group', onMessage)
}

export function startCalendarConsumer(onAction) {
  return startConsumer(EVENTS_TOPIC, 'calendar-group', onAction)
}
