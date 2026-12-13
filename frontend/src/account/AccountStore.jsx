import { useEffect, useState } from 'react'
import { Provider } from 'react-redux'
import { useAuth } from '../auth/useAuth.js'
import { listenToTabs } from './accountEvents.js'
import { createAccountStore, invalidatePortfolio, portfolioApi } from './portfolioApi.js'

export default function AccountStore({ children }) {
  const { withAccessToken } = useAuth()
  const [store] = useState(() => createAccountStore(withAccessToken))
  useEffect(() => {
    let dirty = false
    const refreshVisible = () => {
      if (dirty && !document.hidden) {
        dirty = false
        invalidatePortfolio(store)
      }
    }
    const unsubscribe = listenToTabs(type => {
      if (type === 'portfolio-changed') {
        dirty = true
        refreshVisible()
      }
    })
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', refreshVisible)
      for (const read of store.dispatch(portfolioApi.util.getRunningQueriesThunk())) read.abort()
      store.dispatch(portfolioApi.util.resetApiState())
    }
  }, [store])
  return <Provider store={store}>{children}</Provider>
}
