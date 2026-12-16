import DashboardTour from '../components/DashboardTour.jsx'
import React, { useEffect, useCallback } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useStore } from 'react-redux'
import FirstCardPanel from '../components/FirstCardPanel.jsx'
import Shell from '../components/DashboardLayout.jsx'
import Icon from '../components/Icon.jsx'
import { useCardOffer } from './useCardOffer.js'
import { useAuth } from '../auth/useAuth.js'
import { cardOptions } from '../cardPlans.js'
import CardPlans from './CardPlans.jsx'
import Catalog from './DashboardCardsPage.jsx'
import { networks } from './cardNetworks.js'
import H from './DashboardHomePage.module.css'
import C from './DashboardCardsPage.module.css'
import AccountView from './account-view.mjs'
import FundingHistory from '../account/FundingHistory.jsx'
import { notifyTabs } from '../account/accountEvents.js'
import { freshSeconds, invalidatePortfolio, portfolioApi } from '../account/portfolioApi.js'

const bindings = { React, Shell, Icon, H, C, Catalog, CardPlans, cardOptions, FirstCardPanel, Networks: networks, useIdentity: useAuth, useLocation, Link, FundingHistory }

export default function AccountPage({ page }) {
  const { user } = useAuth()
  const [showCardOffer, setShowCardOffer] = useCardOffer(user.id)
  const store = useStore()
  const navigate = useNavigate()
  const location = useLocation()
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
    window.addEventListener('focus', refreshIfStale)
    window.addEventListener('online', refreshIfStale)
    document.addEventListener('visibilitychange', refreshIfStale)
    return () => {
      window.removeEventListener('focus', refreshIfStale)
      window.removeEventListener('online', refreshIfStale)
      document.removeEventListener('visibilitychange', refreshIfStale)
    }
  }, [location.key, refetch, fulfilledTimeStamp])

  return <>
    <AccountView key={location.pathname + location.search} page={page} {...bindings}
    showCardOffer={showCardOffer} dismissCardOffer={() => setShowCardOffer(false)}
    navigate={navigate} portfolio={portfolio} onAccountChanged={changed} />
    {page === 'home' && portfolio.currentData && !portfolio.isError &&
      <DashboardTour key={user.id} userId={user.id} account={portfolio.currentData}
        testing={new URLSearchParams(location.search).get('tour') === '1'} />}
  </>
}
