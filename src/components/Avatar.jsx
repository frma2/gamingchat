import styles from '../styles/Avatar.module.scss'

// round avatar picture, or a circle with the user's initial when they haven't picked one; size is in rem
export default function Avatar({ name, url, size = 1.4 }) {
  const style = { '--avatar-size': `${size}rem` }
  if (url) {
    return <img src={url} alt="" className={styles.avatar} style={style} />
  }
  return (
    <span className={`${styles.avatar} ${styles.initial}`} style={style} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  )
}
