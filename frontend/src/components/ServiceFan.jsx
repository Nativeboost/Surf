import useNearbyArtwork from './useNearbyArtwork.js'
import { useState } from 'react'
import styles from './ServiceFan.module.css'

const labels = {
  virtual: ['Booking.com','Netflix','bet365','Gmail','Canva','Slack','Steam','Telegram','Figma','OpenAI','Asana','Airbnb','AWS','Dropbox','Notion','Claude','Jira','Linear'],
  igaming: ['PlayStation','Twitch','Riot Games','bet365','PokerStars','Steam','Epic Games','Discord','Roblox','Nintendo','EA','Battle.net','FACEIT','Ubisoft','Rockstar Games','Unity','Telegram','X'],
  ai: ['Hugging Face','Mistral AI','Perplexity','OpenAI','Claude','Gemini','Midjourney','Runway','Replit','ElevenLabs','Grammarly','Notion','Cursor','GitHub Copilot','Canva','Figma','GitHub','Linear'],
  ads: ['Pinterest','Reddit','X','Google Ads','Meta','TikTok','LinkedIn','Yahoo','Microsoft','Spotify','Amazon','YouTube','Instagram','Facebook','Shopify','Telegram','HubSpot','Snapchat'],
  saas: ['Asana','Atlassian','GitHub','Notion','Slack','AWS','Google Cloud','Jira','Linear','HubSpot','Salesforce','Vercel','Figma','Zoom','Dropbox','Cloudflare','DigitalOcean','Intercom'],
  subscriptions: ['Duolingo','Medium','HBO','Netflix','Spotify','YouTube','Apple','Prime Video','Adobe','Amazon','OpenAI','LinkedIn','Twitch','Canva','X','Discord','Telegram','Microsoft'],
}

// Coordinates in the original artwork are independent of the responsive grid.
const centers = [
  [148,73],[214,60],[284,49],[352,38],[422,31],[492,38],[565,45],[632,51],[698,64],
  [138,130],[211,125],[282,112],[352,104],[422,99],[492,104],[565,110],[632,119],[701,130],
]

function sprite(sheet, index) {
  // The home sheet has full colour even at the edges of the arc.
  const home = sheet === 'virtual'
  const [width, height, size] = home ? [366,474.5,64] : [840,171.5,50]
  const [x,y] = home
    ? [55.5 + 85 * ((index % 4) + (index >= 16 ? 1 : 0)), 60 + 87 * Math.floor(index / 4)]
    : centers[index]
  return {
    backgroundImage: home ? 'url(/images/services-mobile-home.webp)' : 'url(/images/fast/services-arc-' + sheet + '.webp)',
    backgroundSize: width / size * 100 + '% auto',
    backgroundPosition: (x - size/2) / (width - size) * 100 + '% ' + (y - size/2) / (height - size) * 100 + '%',
  }
}

const icons = Object.fromEntries(Object.entries(labels).map(([sheet, names]) =>
  [sheet, names.map((name, index) => ({ name, style: sprite(sheet, index) }))]
))
const sets = { ...icons, home: icons.virtual }
const offsets = [66, 39, 19, 6, 0, 6, 19, 39, 66]

export default function ServiceFan({ variant, id, items = sets[variant] }) {
  const [artRef, nearby] = useNearbyArtwork()
  const [selected, select] = useState(null)
  return (
    <section ref={artRef} id={id} className={styles.fan} aria-label="Supported services"
      onKeyDown={event => { if (event.key === 'Escape') select(null) }}>
      {items.map(({ name, style }, index) => {
        const shift = columns => selected !== null && Math.floor(selected / columns) === Math.floor(index / columns)
          ? Math.sign(index - selected) * 4 : 0
        const desktop = shift(9)
        const mobile = shift(4)
        return (
          <button key={name} type="button" className={styles.tile} aria-label={name}
            aria-pressed={selected === index} data-shift={!!(desktop || mobile) || undefined}
            style={{ '--offset': offsets[index % 9] + '%', '--desktop': desktop + 'px', '--mobile': mobile + 'px' }}
            onClick={() => select(selected === index ? null : index)}>
            <span><i style={nearby ? style : undefined} /></span>
          </button>
        )
      })}
    </section>
  )
}
