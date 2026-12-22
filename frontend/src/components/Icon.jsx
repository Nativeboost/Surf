const paths = {
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18M7.5 14h1m3 0h1m3 0h1m-9 3.5h1m3 0h1"/></>,
  gauge: <><path d="M3.3 18a10 10 0 1 1 17.4 0H3.3ZM12 14l4-5M5 13h1m6-7v1m6 6h1"/><circle cx="12" cy="14" r="1"/></>,
  overview: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
  transactions: <><rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="M3 9h18M3 14.5h18M9 9v11"/></>,
  issueCard: <><path d="M11 19H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v5M2 9h20M6 14h3M18 14v8m-4-4h8"/></>,
  deposit: <path d="M12 3v12m-5-5 5 5 5-5M3 14v4a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-4"/>,
  history: <path d="M3 5v5h5M3.2 10a9 9 0 1 1 .7 6M12 7v5l3.5 2"/>,
  settings: <><path d="M4 7h6m4 0h6M4 17h10m4 0h2" /><circle cx="12" cy="7" r="2" /><circle cx="16" cy="17" r="2" /></>,
  deactivate: <><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></>,
  freeze: <path d="M12 2v20m-3-18 3 3 3-3m-6 16 3-3 3 3M3.34 7l17.32 10M4 10.6l.95-2.67 3.3-.23m7.5 8.6 3.3-.23.95-2.67M3.34 17 20.66 7M4 13.4l.95 2.67 3.3.23m7.5-8.6 3.3.23.95 2.67" />,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
  home: <><path d="m3 10 9-7 9 7v10h-6v-6H9v6H3z" /></>,
  telegram: <><path d="m3 11 18-7-4 16-6-5-3 2v-4l9-6-10 5z" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></>,
  support: <><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1-4a8.5 8.5 0 1 1 16-4.5Z" /><path d="M8 10h8M8 13h5" /></>,
  chevron: <path d="m6 9 6 6 6-6" />,
  arrow: <path d="M5 12h14M13 5l7 7-7 7" />,
  check: <path d="m5 12 4.2 4.2L19 6.8" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  card: <><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><path d="M3.5 9.5h17M7 14h3" /></>,
  list: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r=".9" /><circle cx="4.5" cy="12" r=".9" /><circle cx="4.5" cy="18" r=".9" /></>,
  database: <><ellipse cx="12" cy="5.5" rx="7.5" ry="3" /><path d="M4.5 5.5v5.2c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V5.5M4.5 10.7v5.2c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-5.2" /></>,
  game: <><path d="M7.2 8h9.6a3.8 3.8 0 0 1 3.6 2.7l1.1 3.9a2.8 2.8 0 0 1-4.5 2.9l-2.1-1.7H9.1L7 17.5a2.8 2.8 0 0 1-4.5-2.9l1.1-3.9A3.8 3.8 0 0 1 7.2 8Z" /><path d="M7 11v4m-2-2h4m7-1h.01M18 14h.01" /></>,
  sparkle: <><path d="m12 3 1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5L12 3Z" /><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z" /></>,
  shield: <><path d="M12 3.5 19 6v5.2c0 4.4-3 7.6-7 9.3-4-1.7-7-4.9-7-9.3V6l7-2.5Z" /><path d="m9 12 2 2 4-4" /></>,
  wallet: <><path d="M4.5 6.5h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z" /><path d="M4.5 6.5V5a2 2 0 0 1 2-2h11M15 12h5" /><circle cx="15.5" cy="12" r=".8" /></>,
  swap: <><path d="M4 8h15l-3.5-3.5M20 16H5l3.5 3.5" /></>,
  coin: <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5c-.8-.8-1.9-1.2-3.5-1.2-2.1 0-3.4 1-3.4 2.5 0 3.8 6.8 1.5 6.8 5 0 1.5-1.4 2.7-3.6 2.7-1.5 0-2.8-.5-3.8-1.4M12 5.7v12.6" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3.5 12h17M12 3c2.2 2.4 3.3 5.4 3.3 9s-1.1 6.6-3.3 9c-2.2-2.4-3.3-5.4-3.3-9S9.8 5.4 12 3Z" /></>,
  megaphone: <><path d="M4 10v4h3l9 4V6l-9 4H4Z" /><path d="m7 14 1.5 5h3L10 15M19 9l2-1m-2 8 2 1" /></>,
  cloud: <path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.2-1.5A4.8 4.8 0 0 0 7 18Z" />,
  repeat: <><path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3" /></>,
  pencil: <><path d="m14.5 5.5 4 4M4 20l4.5-1 12-12a2.8 2.8 0 0 0-4-4l-12 12z" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  star: <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />,
  trust: <><path d="m12 2.8 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 2.8Z" /></>,
}

export default function Icon({ name, size = 20, strokeWidth = 1.8, className, title }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : 'true'}
      role={title ? 'img' : undefined}
      aria-label={title}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {paths[name] ?? paths.card}
    </svg>
  )
}
