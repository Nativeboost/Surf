import AccountSecurity from './AccountSecurity.jsx'
import { useAuth } from '../auth/useAuth.js'
import DashboardLayout from '../components/DashboardLayout.jsx'
import { useCardOffer } from './useCardOffer.js'
import styles from './DashboardSettingsPage.module.css'

export default function DashboardSettingsPage() {
  const { user } = useAuth()
  const [showOffer, setShowOffer] = useCardOffer(user.id)

  return (
    <DashboardLayout>
      <h1 className={styles.title}>Settings</h1>
      <AccountSecurity key={user.id} />
      <label className={styles.preference}>
        Show the new card offer on mobile Home
        <input type="checkbox" checked={showOffer} onChange={event => setShowOffer(event.target.checked)} />
      </label>
    </DashboardLayout>
  )
}
