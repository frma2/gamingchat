import Avatar from './Avatar.jsx'
import styles from '../styles/UserList.module.scss'

export default function UserList({ users, currentUser, activeConversation, onSelect, avatars = {} }) {
  return (
    <aside className={styles.sidebar}>
      <button
        type="button"
        className={`${styles.publicEntry} ${activeConversation === 'public' ? styles.active : ''}`}
        onClick={() => onSelect('public')}
      >
        # Public Chat
      </button>
      <h3 className={styles.subheading}>Online ({users.length})</h3>
      <ul className={styles.list}>
        {users.map((name) => (
          <li key={name}>
            <button
              type="button"
              className={`${styles.entry} ${activeConversation === name ? styles.active : ''}`}
              onClick={() => onSelect(name)}
              disabled={name === currentUser}
            >
              <span className={styles.dot} />
              <Avatar name={name} url={avatars[name]} size={1.4} />
              {name}
              {name === currentUser && <span className={styles.you}> (you)</span>}
            </button>
          </li>
        ))}
      </ul>
    </aside>
  )
}
