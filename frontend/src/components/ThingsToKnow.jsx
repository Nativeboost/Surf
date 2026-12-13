import styles from './ThingsToKnow.module.css'

const thingsToKnow = [
  [
    'Is this a monthly subscription?',
    'The card issuance fee is paid once. The current card plans have no monthly maintenance fee.',
  ],
  [
    'What does a crypto top-up cost?',
    'The current fee table lists a 3% crypto top-up fee. Check the supported asset and network before sending funds.',
  ],
  [
    'Which card supports Apple Pay and Google Pay?',
    'Choose the Apple & Google Pay card for in-store and mobile payments. The Virtual Card is designed for online purchases.',
  ],
  [
    'Is the physical card available now?',
    'The physical card is coming soon. Its listed one-time issuance fee is $450.00.',
  ],
]

export default function ThingsToKnow() {
  return (
    <section className={styles.thingsToKnow} id="faq" aria-labelledby="things-to-know-title">
      <h2 className={styles.thingsToKnow__title} id="things-to-know-title">
        A few things to know
      </h2>
      <div className={styles.thingsToKnow__grid}>
        {thingsToKnow.map(([title, copy]) => (
          <article className={styles.thingsToKnow__card} key={title}>
            <h3>{title}</h3>
            <p>{copy}</p>
          </article>
        ))}
      </div>
    </section>
  )
}
