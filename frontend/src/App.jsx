import { Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { lazy, Suspense, useEffect } from 'react'
import CookieNotice from './components/CookieNotice.jsx'
import HomePage from './pages/HomePage.jsx'
import CardsForIGamingPage from './pages/CardsForIGamingPage.jsx'
import VirtualCardPage from './pages/VirtualCardPage.jsx'
import AboutPage from './pages/AboutPage.jsx'
import PricingPage from './pages/PricingPage.jsx'
import ProductUseCasePage from './pages/ProductUseCasePage.jsx'
import DashboardSettingsPage from './pages/DashboardSettingsPage.jsx'
import DashboardHomePage from './pages/DashboardHomePage.jsx'
import DashboardCardsPage from './pages/DashboardCardsPage.jsx'
import DashboardSupportPage from './pages/DashboardSupportPage.jsx'
import LegalDocumentPage from './pages/LegalDocumentPage.jsx'
import LoginModalPreviewPage from './pages/LoginModalPreviewPage.jsx'
import { GuestOnly, RequireAuth } from './auth/RouteGuards.jsx'
import {
  EmailConfirmedPage,
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
} from './pages/AuthPages.jsx'

const loadAccount = () => import('./pages/AccountPage.jsx')
const AccountPage = lazy(loadAccount)

// Fetch the dashboard chunk during session restoration. Portfolio data
// and first-visit eligibility still stay behind RequireAuth.
if (typeof window !== 'undefined' && window.location.pathname === '/dashboard' &&
    import.meta.env.VITE_DESIGN_PREVIEW !== true) {
  void loadAccount().catch(() => {}) // The route handles load errors on render.
}

// Email code requests and verification belong to the public site's origin.
// Leave the preview before collecting any credentials. Never copy arbitrary query data.
function PublicAccountEntry({ signup, password, cards }) {
  const target = new URL(signup ? '/register' : '/login', 'https://surf.cards')
  if (password) target.searchParams.set('password', '1')
  if (cards) target.searchParams.set('next', 'cards')
  const href = target.href
  useEffect(() => { window.location.replace(href) }, [href])
  return <main><a href={href}>Continue on surf.cards</a></main>
}

function AccountEntry({ signup = false }) {
  const [params] = useSearchParams()
  const { state } = useLocation()
  const password = !signup && params.get('password') === '1'
  const intent = signup || params.get('intent') === 'signup' ? 'register' : 'login'
  const host = window.location.hostname
  if (import.meta.env.VITE_DESIGN_PREVIEW !== true &&
      (host === 'surfcard.pages.dev' || host.endsWith('.surfcard.pages.dev'))) {
    return <PublicAccountEntry signup={!password && intent === 'register'} password={password}
      cards={params.get('next') === 'cards' || state?.from?.pathname === '/dashboard/cards'} />
  }
  if (password) return <LoginPage />
  return <LoginModalPreviewPage key={intent} intent={intent} />
}

function CardsEntry() {
  const { search, hash } = useLocation()
  const params = new URLSearchParams(search)
  if (!params.has('invoice') && !params.has('buy') && (params.has('fund') || params.get('step') === 'network')) {
    if (params.get('step') === 'network') params.delete('step')
    return <Navigate replace to={{ pathname: '/dashboard/add-money', search: params.toString(), hash }} />
  }
  return import.meta.env.VITE_DESIGN_PREVIEW === true ? <DashboardCardsPage /> : <AccountPage page="cards" />
}

const BlogPage = lazy(() => import('./pages/BlogPage.jsx'))

function JournalRoute() {
  return <Suspense fallback={<main aria-busy="true" />}><BlogPage /></Suspense>
}

export default function App() {
  return (
    <Routes>
      <Route element={<><div className="public-layout"><Outlet /></div><CookieNotice /></>}>
      <Route path="/" element={<HomePage />} />
      <Route path="/blog" element={<JournalRoute />} />
      <Route path="/blog/:slug" element={<JournalRoute />} />
      <Route path="/cards-for-igaming" element={<CardsForIGamingPage />} />
      <Route path="/virtual-card" element={<VirtualCardPage />} />
      <Route path="/about-us" element={<AboutPage />} />
      <Route path="/pricing" element={<PricingPage />} />
      <Route path="/terms-and-conditions" element={<LegalDocumentPage documentKey="terms" />} />
      <Route path="/aml-policy" element={<LegalDocumentPage documentKey="aml" />} />
      <Route path="/cookie-policy" element={<LegalDocumentPage documentKey="cookies" />} />
      <Route path="/privacy-policy" element={<LegalDocumentPage documentKey="privacy" />} />
      {import.meta.env.VITE_DESIGN_PREVIEW === true && <>
      <Route path="/login-modal-preview/code" element={<LoginModalPreviewPage step="code" />} />
      <Route path="/login-modal-preview" element={<LoginModalPreviewPage step="email" />} />
      </>}
      <Route
        path="/cards-for-ai-tools"
        element={
          <ProductUseCasePage
            label="CARD FOR AI TOOLS"
            accent="AI tools"
            description="Pay for ChatGPT, Claude, Midjourney and any AI service with crypto. One card for every subscription and API bill, ready in 2 minutes."
            secondaryText="See supported tools"
            fanVariant="ai"
            toasts={[
              { src: '/images/toast-openai.png', alt: 'OpenAI API credits -$25.00', slot: 'tl' },
              { src: '/images/toast-midjourney.png', alt: 'Midjourney Monthly plan -$30.00', slot: 'tr' },
              { src: '/images/toast-gemini.png', alt: 'Gemini Monthly plan -$19.99', slot: 'bl' },
              { src: '/images/toast-claude.png', alt: 'Claude Team seat -$20.00', slot: 'br' },
            ]}
          />
        }
      />
      <Route
        path="/cards-for-ads"
        element={
          <ProductUseCasePage
            label="CARDS FOR ADS"
            accent="ads"
            description="Run campaigns on Google, Meta and TikTok with crypto. A separate card for each ad account keeps budgets clear and payments stable."
            secondaryText="See ad platforms"
            fanVariant="ads"
            toasts={[
              { src: '/images/toast-ads-google.png', alt: 'Google Ads Campaign payment -$450.00', slot: 'tl' },
              { src: '/images/toast-ads-meta.png', alt: 'Meta Ads Ad account top-up -$320.00', slot: 'tr' },
              { src: '/images/toast-ads-tiktok.png', alt: 'TikTok Ads Campaign budget -$180.00', slot: 'br' },
              { src: '/images/toast-ads-linkedin.png', alt: 'LinkedIn Ads Campaign payment -$210.00', slot: 'bl' },
            ]}
          />
        }
      />
      <Route
        path="/cards-for-saas"
        element={
          <ProductUseCasePage
            label="CARDS FOR SAAS"
            accent="SaaS"
            description="Pay for Notion, Slack, AWS and every tool your team runs on. Crypto in, fiat out, with a clear limit for each service."
            secondaryText="See supported services"
            fanVariant="saas"
            toasts={[
              { src: '/images/toast-saas-figma.png', alt: 'Figma Team plan -$72.00', slot: 'tl' },
              { src: '/images/toast-saas-notion.png', alt: 'Notion Workspace plan -$24.00', slot: 'tr' },
              { src: '/images/toast-saas-slack.png', alt: 'Slack Monthly invoice -$48.00', slot: 'br' },
              { src: '/images/toast-saas-aws.png', alt: 'AWS Cloud services -$84.00', slot: 'bl' },
            ]}
          />
        }
      />
      <Route
        path="/cards-for-subscriptions"
        element={
          <ProductUseCasePage
            label="CARDS FOR SUBSCRIPTIONS"
            accent="subscriptions"
            description="Keep Netflix, Spotify, YouTube Premium and every recurring payment running on crypto. Set a limit and never get a surprise charge."
            secondaryText="See supported services"
            fanVariant="subscriptions"
            toasts={[
              { src: '/images/toast-sub-spotify.png', alt: 'Spotify Monthly plan -$11.99', slot: 'tl' },
              { src: '/images/toast-sub-netflix.png', alt: 'Netflix Subscription -$15.49', slot: 'tr' },
              { src: '/images/toast-sub-youtube.png', alt: 'YouTube Monthly plan -$13.99', slot: 'bl' },
              { src: '/images/toast-sub-adobe.png', alt: 'Adobe Creative tools -$29.99', slot: 'br' },
            ]}
          />
        }
      />

      </Route>
      <Route element={<GuestOnly />}>
        <Route path="/login" element={<AccountEntry />} />
        <Route path="/register" element={<AccountEntry signup />} />
        <Route path="/dashboard/email-code" element={<AccountEntry />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Route>
      <Route path="/email-confirmed" element={<EmailConfirmedPage />} />

      <Route element={<RequireAuth />}>
        <Route path="/dashboard" element={import.meta.env.VITE_DESIGN_PREVIEW === true ? <DashboardHomePage /> : <AccountPage page="home" />} />
        <Route path="/dashboard/cards" element={<CardsEntry />} />
        <Route path="/dashboard/add-money" element={import.meta.env.VITE_DESIGN_PREVIEW === true ? <DashboardHomePage fundingPreview /> : <AccountPage page="add-money" />} />
        <Route path="/dashboard/support" element={<DashboardSupportPage />} />
        <Route path="/dashboard/settings" element={<DashboardSettingsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
