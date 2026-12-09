import { useEffect, useRef } from 'react'
import Avatar from './Avatar.jsx'
import styles from '../styles/VoicePanel.module.scss'

function RemoteAudio({ stream }) {
  const audioRef = useRef(null)

  useEffect(() => {
    if (audioRef.current) audioRef.current.srcObject = stream
  }, [stream])

  return <audio ref={audioRef} autoPlay />
}

// video is always muted: audio is played by RemoteAudio, and the local preview must not echo the microphone
function CameraTile({ stream, name, self }) {
  const videoRef = useRef(null)

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream
  }, [stream])

  return (
    <figure className={styles.tile}>
      <video ref={videoRef} className={self ? styles.mirrored : undefined} autoPlay playsInline muted />
      <figcaption className={styles.tileName}>{self ? `${name} (you)` : name}</figcaption>
    </figure>
  )
}

function cameraGridColumnsClass(count) {
  if (count >= 6) return styles.threeColumns
  if (count >= 3) return styles.twoColumns
  return ''
}

export default function VoicePanel({ voice, currentUser, avatars = {} }) {
  const {
    participants,
    joined,
    joining,
    muted,
    noiseSuppression,
    remoteStreams,
    remoteCameras,
    cameraStream,
    cameraStarting,
    error,
    join,
    leave,
    toggleMute,
    toggleNoiseSuppression,
    toggleCamera,
  } = voice

  const cameraStreamFor = (name) => {
    if (name === currentUser) return cameraStream
    return remoteCameras[name] ? remoteStreams[name] : null
  }
  const activeCameras = participants.filter((name) => cameraStreamFor(name))

  return (
    <section className={`${styles.panel} ${activeCameras.length > 0 ? styles.withCameras : ''}`}>
      <h2 className={styles.heading}>🔊 Public Voice ({participants.length})</h2>
      <div className={styles.body}>
        <div className={styles.sidebar}>
          <ul className={styles.list}>
            {participants.map((name) => (
              <li key={name} className={styles.participant}>
                <span className={`${styles.dot} ${name !== currentUser && !remoteStreams[name] ? styles.connecting : ''}`} />
                <Avatar name={name} url={avatars[name]} size={1.4} />
                {name}
                {name === currentUser && <span className={styles.you}> (you{muted ? ', muted' : ''})</span>}
              </li>
            ))}
            {participants.length === 0 && <li className={styles.empty}>Nobody is talking yet</li>}
          </ul>
          {error && <p className={styles.error}>{error}</p>}
        </div>
        {activeCameras.length > 0 && (
          <div className={styles.cameraArea}>
            <div className={`${styles.cameraGrid} ${cameraGridColumnsClass(activeCameras.length)}`}>
              {activeCameras.map((name) => (
                <CameraTile key={name} stream={cameraStreamFor(name)} name={name} self={name === currentUser} />
              ))}
            </div>
          </div>
        )}
      </div>
      <div className={styles.actions}>
        {joined ? (
          <>
            <button
              type="button"
              className={styles.button}
              onClick={toggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              title={muted ? 'Unmute' : 'Mute'}
            >
              <svg
                className={styles.micIcon}
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0" />
                <line x1="12" y1="18" x2="12" y2="22" />
                {muted && <line x1="3" y1="3" x2="21" y2="21" />}
              </svg>
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={toggleNoiseSuppression}
              aria-pressed={noiseSuppression}
              aria-label={noiseSuppression ? 'Noise filter: on' : 'Noise filter: off'}
              title={noiseSuppression ? 'Noise filter: on' : 'Noise filter: off'}
            >
              <svg
                className={styles.micIcon}
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="4" y1="10" x2="4" y2="14" />
                <line x1="8" y1="6" x2="8" y2="18" />
                <line x1="12" y1="3" x2="12" y2="21" />
                <line x1="16" y1="7" x2="16" y2="17" />
                <line x1="20" y1="10" x2="20" y2="14" />
                {!noiseSuppression && <line x1="3" y1="3" x2="21" y2="21" />}
              </svg>
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={toggleCamera}
              disabled={cameraStarting}
              aria-label={cameraStream ? 'Turn camera off' : 'Turn camera on'}
              title={cameraStream ? 'Turn camera off' : 'Turn camera on'}
            >
              <svg
                className={styles.micIcon}
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2" y="6" width="13" height="12" rx="2" />
                <path d="M15 10l7-4v12l-7-4z" />
                {!cameraStream && <line x1="3" y1="3" x2="21" y2="21" />}
              </svg>
            </button>
            <button type="button" className={`${styles.button} ${styles.leave}`} onClick={leave}>
              Leave
            </button>
          </>
        ) : (
          <button type="button" className={`${styles.button} ${styles.join}`} onClick={join} disabled={joining}>
            {joining ? 'Joining…' : 'Join voice'}
          </button>
        )}
      </div>
      {Object.entries(remoteStreams).map(([name, stream]) => (
        <RemoteAudio key={name} stream={stream} />
      ))}
    </section>
  )
}
