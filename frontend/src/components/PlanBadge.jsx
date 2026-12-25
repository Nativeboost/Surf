export default function PlanBadge({ className, children }) {
  return (
    <span className={className}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M14 3C14 10.6 16.4 13 24 13C16.4 13 14 15.4 14 23C14 15.4 11.6 13 4 13C11.6 13 14 10.6 14 3Z" />
        <path d="M5 .3C5 3.87 6.13 5 9.7 5C6.13 5 5 6.13 5 9.7C5 6.13 3.87 5 .3 5C3.87 5 5 3.87 5 .3Z" />
      </svg>
      {children}
    </span>
  )
}
