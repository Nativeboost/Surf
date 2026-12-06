import React from 'react'
import { useLocation } from 'react-router-dom'
import Shell from '../components/DashboardLayout.jsx'
import Icon from '../components/Icon.jsx'
import { useAuth } from '../auth/useAuth.js'
import Catalog from './DashboardCardsPage.jsx'
import { networks } from './cardNetworks.js'
import H from './DashboardHomePage.module.css'
import C from './DashboardCardsPage.module.css'
import AccountView from './account-view.mjs'

const bindings = { React, Shell, Icon, H, C, Catalog, Networks: networks, useIdentity: useAuth, useLocation }

export default function AccountPage({ page }) {
  return <AccountView page={page} {...bindings} />
}
