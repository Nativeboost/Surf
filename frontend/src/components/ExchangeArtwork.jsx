import wallet from '../../public/images/exchange/wallet.svg?raw'
import ads from '../../public/images/exchange/ads.svg?raw'
import topup from '../../public/images/exchange/topup.svg?raw'
import meta from '../../public/images/exchange/meta.svg?raw'
import notion from '../../public/images/exchange/notion.svg?raw'

// These local Figma exports share a canvas. Keep their paths inline so the
// browser paints the phone and notifications at the device's pixel density.
const layers = { __html: wallet + ads + topup + meta + notion }

export default function ExchangeArtwork({ className }) {
  return (
    <svg className={className} viewBox="0 0 947 557" focusable="false"
      data-exchange-artwork="" dangerouslySetInnerHTML={layers} />
  )
}
