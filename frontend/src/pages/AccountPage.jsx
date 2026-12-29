import CardArtwork from '../components/CardArtwork.jsx'
import DashboardTour, { hasTourProgress } from '../components/DashboardTour.jsx'
import styles from '../components/DashboardTour.module.css'
import React, { useEffect, useCallback } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useStore } from 'react-redux'
import FirstCardPanel from '../components/FirstCardPanel.jsx'
import Shell from '../components/DashboardLayout.jsx'
import Icon from '../components/Icon.jsx'
import { useBalancePrivacy, useCardOffer } from './useCardOffer.js'
import { useAuth } from '../auth/useAuth.js'
import { cardOptions } from '../cardPlans.js'
import HomeTabs from '../account/HomeTabs.jsx'
import Catalog from './DashboardCardsPage.jsx'
import { networks } from './cardNetworks.js'
import H from './DashboardHomePage.module.css'
import F from './AddMoney.module.css'
import C from './DashboardCardsPage.module.css'
import AccountView from './account-view.mjs'
import FundingHistory from '../account/FundingHistory.jsx'
import { notifyTabs } from '../account/accountEvents.js'
import { freshSeconds, invalidatePortfolio, portfolioApi } from '../account/portfolioApi.js'

const bindings = { CardArtwork, React, Shell, Icon, H, F, C, Catalog, HomeTabs, cardOptions, FirstCardPanel, Networks: networks, useIdentity: useAuth, useLocation, Link, FundingHistory }

export default function AccountPage({ page }) {
  const { user } = useAuth()
  const [showCardOffer, setShowCardOffer] = useCardOffer(user.id)
  const [hideBalancesByDefault] = useBalancePrivacy(user.id)
  const store = useStore()
  const navigate = useNavigate()
  const location = useLocation()
  const warmHistory = portfolioApi.usePrefetch('fundingHistory', { ifOlderThan: freshSeconds })
  const portfolio = portfolioApi.usePortfolioQuery()
  const { refetch, fulfilledTimeStamp } = portfolio
  const changed = useCallback(() => {
    invalidatePortfolio(store)
    notifyTabs('portfolio-changed')
  }, [store])

  useEffect(() => {
    function refreshIfStale() {
      if (document.visibilityState === 'visible' && (!fulfilledTimeStamp || Date.now() - fulfilledTimeStamp >= freshSeconds * 1000)) refetch()
    }
    refreshIfStale()
    window.addEventListener('pageshow', refreshIfStale)
    window.addEventListener('focus', refreshIfStale)
    window.addEventListener('online', refreshIfStale)
    document.addEventListener('visibilitychange', refreshIfStale)
    return () => {
      window.removeEventListener('pageshow', refreshIfStale)
      window.removeEventListener('focus', refreshIfStale)
      window.removeEventListener('online', refreshIfStale)
      document.removeEventListener('visibilitychange', refreshIfStale)
    }
  }, [location.key, refetch, fulfilledTimeStamp])

  // Don't paint the empty dashboard for one frame before we know whether
  // to open the welcome dialog. Never cover an error, a retry or cached data.
  if (page === 'home' && portfolio.isLoading && !portfolio.currentData && !hasTourProgress(user.id)) {
    return <main className={styles.pending} role="status" aria-label="Loading your dashboard">
      <img src="/images/surf-card-mark.png" width="64" height="64" alt="" />
    </main>
  }

  return <>
    <AccountView key={user.id + location.pathname + location.search} page={page} {...bindings} warmHistory={warmHistory}
      hideBalancesByDefault={hideBalancesByDefault}
      showCardOffer={showCardOffer} dismissCardOffer={() => setShowCardOffer(false)}
      navigate={navigate} portfolio={portfolio} onAccountChanged={changed} />
    {(!location.search || location.search === '?tour=1') && !portfolio.isError && portfolio.currentData &&
      <DashboardTour key={user.id + location.search} userId={user.id} account={portfolio.currentData}
        running={location.search === '?tour=1' && page === 'home'} />}
  </>
}
