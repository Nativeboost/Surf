import { useState } from 'react'
import strip from './HomeSections.module.css'
import styles from './ServiceFan.module.css'

const labels = {
  virtual: ['Booking.com','Netflix','bet365','Gmail','Canva','Slack','Steam','Telegram','Figma','OpenAI','Asana','Airbnb','AWS','Dropbox','Notion','Claude','Jira','Linear'],
  igaming: ['PlayStation','Twitch','Riot Games','bet365','PokerStars','Steam','Epic Games','Discord','Roblox','Nintendo','EA','Battle.net','FACEIT','Ubisoft','Rockstar Games','Unity','Telegram','X'],
  ai: ['Hugging Face','Mistral AI','Perplexity','OpenAI','Claude','Gemini','Midjourney','Runway','Replit','ElevenLabs','Grammarly','Notion','Cursor','GitHub Copilot','Canva','Figma','GitHub','Linear'],
  ads: ['Pinterest','Reddit','X','Google Ads','Meta','TikTok','LinkedIn','Yahoo','Microsoft','Spotify','Amazon','YouTube','Instagram','Facebook','Shopify','Telegram','HubSpot','Snapchat'],
  saas: ['Asana','Atlassian','GitHub','Notion','Slack','AWS','Google Cloud','Jira','Linear','HubSpot','Salesforce','Vercel','Figma','Zoom','Dropbox','Cloudflare','DigitalOcean','Intercom'],
  subscriptions: ['Duolingo','Medium','HBO','Netflix','Spotify','YouTube','Apple','Prime Video','Adobe','Amazon','OpenAI','LinkedIn','Twitch','Canva','X','Discord','Telegram','Microsoft'],
}

const arc = [[148,73],[214,60],[284,49],[352,38],[422,31],[492,38],[565,45],[632,52],[698,64],
  [138,130],[211,126],[283,112],[352,105],[422,100],[492,103],[565,110],[632,119],[701,130]]

function tileStyle(x, y, size, width, height, spread) {
  return {
    left: (x - size / 2) / width * 100 + '%', top: (y - size / 2) / height * 100 + '%',
    width: size / width * 100 + '%', height: size / height * 100 + '%',
    '--shift': spread + 'px', '--size': width / size * 100 + '% ' + height / size * 100 + '%',
    '--position': (x - size / 2) / (width - size) * 100 + '% ' + (y - size / 2) / (height - size) * 100 + '%',
  }
}

function Artwork({ variant, phone, selected, select }) {
  const gaming = variant === 'igaming'
  const src = phone ? '/images/services-mobile-' + variant + '.webp'
    : '/images/services-arc' + (variant === 'virtual' ? '' : '-' + variant) + '.png'
  const [width, height, size] = phone ? (gaming ? [390,471,82] : [366,474.5,80]) : [840,171.5,60]
  const columns = phone ? 4 : 9
  const layout = phone ? styles.phoneFan : variant === 'saas' ? '' : styles.desktopFan
  return <div className={[strip.brandStrip__arc, styles.artwork, layout].join(' ')} style={{'--art':'url('+src+')'}}>
    <img src={src} width={width * 2} height={height * 2} alt="" />
    {labels[variant].map((name, index) => {
      const row = Math.floor(index / columns)
      const col = index % columns + (phone && row === 4 ? 1 : 0)
      const [x,y] = phone ? (gaming ? [[58,149,240,331][col],[60,149,235,323,410][row]]
        : [[46,137,228,319][col],[61,148,236,323,410][row]]) : arc[index]
      const spread = selected !== null && Math.floor(selected / columns) === row ? Math.sign(index-selected) * 4 : 0
      return <button key={name} type="button" className={styles.tile} aria-label={name} aria-pressed={selected===index}
        data-shift={spread!==0 || undefined} style={tileStyle(x,y,size,width,height,spread)}
        onClick={()=>select(selected===index ? null : index)}><span /></button>
    })}
  </div>
}

export default function ServiceFan({ variant, id }) {
  const [selected, select] = useState(null)
  return <section id={id} className={strip.brandStrip} aria-label="Supported services"
    onKeyDown={event=>{if(event.key==='Escape')select(null)}}>
    <Artwork variant={variant} selected={selected} select={select} />
    {variant !== 'saas' && <Artwork variant={variant} phone selected={selected} select={select} />}
  </section>
}
