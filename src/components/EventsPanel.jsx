import { useState } from 'react'
import styles from '../styles/EventsPanel.module.scss'
import { formatEventDate } from '../utils/formatDate.js'

// datetime-local wants local time as "YYYY-MM-DDTHH:mm", which toISOString (UTC) can't give
function currentLocalDateTime() {
  const now = new Date()
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
  return now.toISOString().slice(0, 16)
}

const emptyForm = () => ({ startsAt: currentLocalDateTime(), title: '', description: '' })

async function request(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || `Request failed: ${res.status}`)
  }
}

export default function EventsPanel({ events, currentUser }) {
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState('')
  const [confirmingId, setConfirmingId] = useState(null) // event whose cancel needs confirming

  // upcoming events soonest first, then past events (most recent first) after them
  const now = Date.now()
  const upcoming = events.filter((e) => e.startsAt >= now).sort((a, b) => a.startsAt - b.startsAt)
  const past = events.filter((e) => e.startsAt < now).sort((a, b) => b.startsAt - a.startsAt)

  const run = async (action) => {
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err.message)
    }
  }

  const handleCreate = (e) => {
    e.preventDefault()
    run(async () => {
      await request('/api/events', 'POST', {
        user: currentUser,
        title: form.title,
        description: form.description,
        startsAt: new Date(form.startsAt).getTime(),
      })
      setForm(emptyForm())
      setShowForm(false)
    })
  }

  const renderEvent = (event, isPast) => {
    const isInterested = event.interested.includes(currentUser)
    return (
      <li key={event.id} className={`${styles.event} ${isPast ? styles.past : ''}`}>
        <div className={styles.date}>{formatEventDate(event.startsAt)}</div>
        <div className={styles.title}>{event.title}</div>
        {event.description && <div className={styles.description}>{event.description}</div>}
        <div className={styles.interested}>
          Interested: {event.interested.length ? event.interested.join(', ') : 'nobody yet'}
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={isInterested ? styles.active : ''}
            onClick={() =>
              run(() => request(`/api/events/${event.id}/interest`, 'POST', { user: currentUser, interested: !isInterested }))
            }
          >
            {isInterested ? 'Not interested' : 'Interested'}
          </button>
          {event.createdBy === currentUser &&
            (confirmingId === event.id ? (
              <span className={styles.confirm}>
                Cancel this event?
                <button
                  type="button"
                  className={styles.danger}
                  onClick={() => run(() => request(`/api/events/${event.id}`, 'DELETE', { user: currentUser }))}
                >
                  Yes, cancel event
                </button>
                <button type="button" onClick={() => setConfirmingId(null)}>
                  Keep
                </button>
              </span>
            ) : (
              <button type="button" className={styles.danger} onClick={() => setConfirmingId(event.id)}>
                Cancel event
              </button>
            ))}
        </div>
      </li>
    )
  }

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <button
          type="button"
          onClick={() => {
            // the default time is refreshed each time the form is opened
            if (!showForm) setForm(emptyForm())
            setShowForm(!showForm)
          }}
        >
          {showForm ? 'Close' : '+ New event'}
        </button>
      </div>
      {showForm && (
        <form className={styles.form} onSubmit={handleCreate}>
          <input type="datetime-local" required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
          <input type="text" required maxLength={100} placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea rows={3} maxLength={1000} placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <button type="submit">Create event</button>
        </form>
      )}
      {error && <div className={styles.error} role="alert">{error}</div>}
      {events.length === 0 ? (
        <p className={styles.empty}>No events yet.</p>
      ) : (
        <ul className={styles.list}>
          {upcoming.map((event) => renderEvent(event, false))}
          {past.map((event) => renderEvent(event, true))}
        </ul>
      )}
    </div>
  )
}
