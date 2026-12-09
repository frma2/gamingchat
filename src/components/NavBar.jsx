import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { BACKGROUNDS, useBackground } from '../context/BackgroundContext.jsx'
import { parseJsonResponse } from '../utils/api.js'
import styles from '../styles/NavBar.module.scss'

export default function NavBar() {
  const { user, logout, updateUser } = useAuth()
  const { background, setBackground } = useBackground()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  const menuRef = useRef(null)
  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!menuOpen) return undefined
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [menuOpen])

  if (!user) return null

  const handleSignOut = () => {
    logout()
    navigate('/login', { replace: true })
  }

  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = '' // lets the same file be picked again later
    if (!file) return
    setAvatarError('')
    setAvatarUploading(true)
    try {
      // the image goes through the generic upload endpoint, then its url is saved on the profile
      const uploadRes = await fetch('/api/uploads', {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      })
      const upload = await parseJsonResponse(uploadRes)
      if (!uploadRes.ok) throw new Error(upload.error || 'Failed to upload image')

      const saveRes = await fetch('/api/auth/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, avatarUrl: upload.url }),
      })
      const saved = await parseJsonResponse(saveRes)
      if (!saveRes.ok) throw new Error(saved.error || 'Failed to save avatar')
      updateUser({ avatarUrl: saved.avatarUrl })
    } catch (err) {
      setAvatarError(err.message)
    } finally {
      setAvatarUploading(false)
    }
  }

  return (
    <nav className={styles.bar}>
      {avatarError && (
        <span className={styles.avatarError} role="alert">
          {avatarError}
        </span>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className={styles.avatarInput}
        onChange={handleAvatarChange}
      />
      <button
        type="button"
        className={styles.avatar}
        onClick={() => fileInputRef.current?.click()}
        disabled={avatarUploading}
        aria-label="Change avatar"
        title="Change avatar"
      >
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt="" className={styles.avatarImage} />
        ) : (
          <span className={styles.avatarInitial} aria-hidden="true">
            {user.name.trim().charAt(0).toUpperCase()}
          </span>
        )}
      </button>
      <span className={styles.user}>{user.name}</span>
      <div className={styles.menu} ref={menuRef}>
        <button
          type="button"
          className={styles.menuButton}
          onClick={() => setMenuOpen((open) => !open)}
          aria-label="Menu"
          aria-expanded={menuOpen}
          title="Menu"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              fill="currentColor"
              d="M4 6h16a1 1 0 1 0 0-2H4a1 1 0 0 0 0 2Zm16 5H4a1 1 0 1 0 0 2h16a1 1 0 1 0 0-2Zm0 7H4a1 1 0 1 0 0 2h16a1 1 0 1 0 0-2Z"
            />
          </svg>
        </button>
        {menuOpen && (
          <div className={styles.dropdown}>
            <div className={styles.dropdownSection}>
              <span className={styles.dropdownLabel}>Background</span>
              <button
                type="button"
                className={`${styles.dropdownItem} ${styles.dropdownItemButton} ${
                  background === BACKGROUNDS.MATRIX ? styles.dropdownItemActive : ''
                }`}
                onClick={() => setBackground(BACKGROUNDS.MATRIX)}
              >
                Matrix
              </button>
              <button
                type="button"
                className={`${styles.dropdownItem} ${styles.dropdownItemButton} ${
                  background === BACKGROUNDS.GALAXY ? styles.dropdownItemActive : ''
                }`}
                onClick={() => setBackground(BACKGROUNDS.GALAXY)}
              >
                Galaxy
              </button>
            </div>
            <div className={styles.dropdownSection}>
              <span className={styles.dropdownLabel}>Profile</span>
              <Link
                className={styles.dropdownItem}
                to="/change-password"
                onClick={() => setMenuOpen(false)}
              >
                Change Password
              </Link>
              <Link
                className={`${styles.dropdownItem} ${styles.dropdownItemDanger}`}
                to="/delete-account"
                onClick={() => setMenuOpen(false)}
              >
                Delete Account
              </Link>
            </div>
          </div>
        )}
      </div>
      <button
        type="button"
        className={styles.signOut}
        onClick={handleSignOut}
        aria-label="Sign out"
        title="Sign out"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            fill="currentColor"
            d="M10 3a1 1 0 0 0 0 2h5v14h-5a1 1 0 1 0 0 2h6a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-6Z"
          />
          <path
            fill="currentColor"
            d="M12.29 8.29a1 1 0 0 1 1.42 0l3 3a1 1 0 0 1 0 1.42l-3 3a1 1 0 0 1-1.42-1.42L13.59 13H4a1 1 0 1 1 0-2h9.59l-1.3-1.29a1 1 0 0 1 0-1.42Z"
          />
        </svg>
      </button>
    </nav>
  )
}
