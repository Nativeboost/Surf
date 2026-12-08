import { Link } from 'react-router-dom'
import styles from './Footer.module.css'

export default function Footer({ reviewsHref = '#reviews' }) {
  return (
    <footer className={styles.footer} id="footer">
      <div className={styles.footer__inner}>
        <div className={styles.footer__top}>
          <div>
            <h3 className={styles.footer__heading}>Legal</h3>
            <ul className={styles.footer__list}>
              <li><Link to="/pricing">Pricing &amp; Fees</Link></li>
              <li><Link to="/terms-and-conditions">Terms &amp; Conditions</Link></li>
              <li><Link to="/privacy-policy">Privacy Policy</Link></li>
              <li><Link to="/aml-policy">AML / KYC Policy</Link></li>
              <li><Link to="/cookie-policy">Cookie Policy</Link></li>
            </ul>
          </div>

          <div>
            <h3 className={styles.footer__heading}>Product</h3>
            <ul className={styles.footer__list}>
              <li><Link to="/virtual-card">Virtual Card</Link></li>
              <li><Link to="/cards-for-igaming">Cards for iGaming</Link></li>
              <li><Link to="/cards-for-ai-tools">Card for AI Tools</Link></li>
              <li><Link to="/cards-for-ads">Cards for Ads</Link></li>
              <li><Link to="/cards-for-saas">Cards for SaaS</Link></li>
              <li><Link to="/cards-for-subscriptions">Cards for Subscriptions</Link></li>
            </ul>
          </div>

          <div>
            <h3 className={styles.footer__heading}>Support</h3>
            <ul className={styles.footer__list}>
              <li><Link to="/about-us">About Us</Link></li>
              <li><a href={reviewsHref}>Reviews</a></li>
              <li><a href="#footer">Blog</a></li>
              <li><Link to="/dashboard/support">Contact us</Link></li>
              <li><a href="#faq">FAQs</a></li>
            </ul>
          </div>

          <div className={styles.footer__rightCol}>
            <span className={styles.footer__langLabel}>Language</span>
            <button type="button" className={styles.footer__langBtn} aria-label="Select language">
              <span className={styles.footer__langLeft}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                </svg>
                <span>English</span>
              </span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>

            <div className={styles.footer__trustpilot}>
              <div className={styles.footer__tpTop}>
                <div className={styles.footer__tpStars} aria-label="5 out of 5 stars">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <span key={i} className={styles.footer__tpStar}>★</span>
                  ))}
                </div>
                <strong className={styles.footer__tpScore}>4.8</strong>
              </div>
              <div className={styles.footer__tpTitle}>Top Rated Service 2026</div>
              <div className={styles.footer__tpSub}>
                <span>verified by</span>
                <span className={styles.footer__tpBrand}>★ Trustpilot</span>
              </div>
            </div>
          </div>
        </div>

        <div className={styles.footer__bottom}>
          <p>© {new Date().getFullYear()} Surf Card. All rights reserved.</p>
          <div className={styles.footer__legal}>
            <Link to="/privacy-policy">Privacy Policy</Link>
            <Link to="/terms-and-conditions">Terms of Service</Link>
            <a href="#footer">Risk Summary</a>
          </div>
        </div>
      </div>
    </footer>
  )
}
