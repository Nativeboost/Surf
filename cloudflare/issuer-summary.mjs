// The deployed Workers compatibility date supports manual redirects. Reject
// all redirects here, before parsing or forwarding any authenticated request.
export async function readCmsSummary(secret, setting, forward) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),
    {name:"HMAC",hash:"SHA-256"},false,["sign"])
  const mac = await crypto.subtle.sign("HMAC",key,encoder.encode("surf-izipay-readiness-v2/" + setting))
  const auth = Array.from(new Uint8Array(mac), b => b.toString(16).padStart(2,"0")).join("")
  const response = await forward(new Request("https://cms.surf.cards/internal-izipay-readiness", {
    method:"POST", headers:{"X-Surf-Pilot-Check":auth,"X-Surf-Pilot-Setting":setting},
    redirect:"manual", signal:AbortSignal.timeout(60000),
  }))
  if (response.status !== 200) {
    await response.body?.cancel()
    throw Error("CMS check unavailable")
  }
  return response.json()
}

// Only called by the one-shot diagnostic when the CMS cannot reconcile its
// records. No local binding or permission to write can be inferred here.
export async function issuerSummary(env, setting, now = Date.now(), cmsStatus = 0) {
  const parts = /^(\d{10}):(\d{4}):(\d{1,8}):(\d{1,4}):(\d{1,8})$/.exec(setting)
  if (!parts || +parts[1]*1000 <= now || +parts[1]*1000 > now+900000) throw Error()
  const [, , suffix, cost, bps, network] = parts
  const token = env.IZIPAY_FLEX_PILOT_KEY
  const secret = env.IZIPAY_FLEX_PILOT_SIGNING_SECRET
  const valid = /^izpk_live_\S+$/.test(token ?? '')
  const result = {
    cmsUnavailable:true, cmsResponded:cmsStatus > 0, cmsNotFound:cmsStatus === 404,
    cmsNotReady:cmsStatus === 503, cmsInvalid:cmsStatus === 200,
    liveKey:valid, signingConfigured:Boolean(secret?.trim()),
    balanceRead:false, cardListRead:false, rejected:false, forbidden:false,
    restricted:false, rateLimited:false, transportFailure:false, redirected:false, invalidJson:false,
    termsAvailable:false,
    priceMatch:false, topUpMatch:false, issueFunds:false, issueQuota:false,
    suffixActive:false, priorEmailMatch:false, noIssuerDuplicate:false,
  }
  if (!valid || !result.signingConfigured) return result

  const encoder = new TextEncoder()
  const signer = await crypto.subtle.importKey("raw",encoder.encode(secret),
    {name:"HMAC",hash:"SHA-256"},false,["sign"])
  async function get(resource) {
    const path = "/api/v1/"+resource
    const ts = String(Math.floor(Date.now()/1000))
    const mac = await crypto.subtle.sign("HMAC",signer,encoder.encode([ts,"GET",path,""].join("\n")))
    const signature = Array.from(new Uint8Array(mac),x=>x.toString(16).padStart(2,"0")).join("")
    try {
      const response = await fetch("https://izipay.me"+path, {
        method:"GET",redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(10000),
        headers:{"Authorization":"Bearer "+token,"X-Timestamp":ts,"X-Signature":signature,
          "User-Agent":"SurfCards-IZIPAY/1.0","Accept":"application/json"},
      })
      if (response.status>=300 && response.status<400) {
        result.redirected = true
        await response.body?.cancel()
        result.transportFailure = true
        return
      }
      result.rejected ||= response.status===401
      result.forbidden ||= response.status===403
      result.rateLimited ||= response.status===429
      const body = await response.json().catch(() => {
        result.transportFailure = result.invalidJson = true
        return null
      })
      result.restricted ||= body?.error?.code==="ACCOUNT_RESTRICTED"
      if (response.ok && body?.success===true && body.data && typeof body.data==="object" &&
          !Array.isArray(body.data) && (body.data.sandbox===undefined || body.data.sandbox===false))
        return body.data
    } catch { result.transportFailure = true }
  }
  const account = await get("balance")
  if (account) {
    result.balanceRead = true
    const price = account.pricing
    const fee = price?.mastercard_issue_usd
    const rate = price?.mastercard_topup_commission_pct
    const flat = price?.topup_network_fee_by_network?.trc20
    const max = account.limits?.max_cards_per_day
    const issued = account.limits?.cards_used_today
    const funds = account.account_balance?.balance_usd
    result.termsAvailable = [fee,rate,flat].every(x=>Number.isFinite(x) && x>=0) && fee>0
    result.priceMatch = result.termsAvailable && fee===Number(cost)/100
    result.topUpMatch = result.termsAvailable && rate===Number(bps)/100 && flat===Number(network)/100
    result.issueFunds = Number.isFinite(fee) && fee>0 && Number.isFinite(funds) && funds>=fee
    result.issueQuota = max===0 || (Number.isSafeInteger(max) && Number.isSafeInteger(issued) && issued>=0 && issued<max)
  }
  if (result.rejected || result.forbidden || result.rateLimited || result.restricted || !account) return result
  // This limited fallback deliberately refuses to infer uniqueness beyond one page.
  const list = await get("cards?limit=100&page=1")
  if (!Array.isArray(list?.cards) || list.page!==1 || list.cards.length>100) return result
  result.cardListRead = true
  if (list.cards.length!==list.total || (list.total && list.total_pages!==1) ||
      list.cards.some(row=>!row?.card_id || typeof row.cardholder_email!=='string' || !row.cardholder_email.trim()) ||
      new Set(list.cards.map(x=>x.card_id)).size!==list.total) return result
  const rows = list.cards.filter(row=>row.issue_status!=='failed')
  const prior = rows.filter(row=>row.last4===suffix)
  const card = prior[0]
  result.suffixActive = prior.length===1 && card.issue_status==="issued" && card.payment_status==="paid" &&
    card.brand==="mastercard" && card.is_frozen===false
  result.priorEmailMatch = result.suffixActive &&
    card.cardholder_email.trim().toLowerCase()===env.SURF_FLEX_PILOT_EMAIL?.trim().toLowerCase()
  const email = env.SURF_BUSINESS_PILOT_EMAIL?.trim().toLowerCase()
  result.noIssuerDuplicate = Boolean(email) && rows.every(row=>row.cardholder_email.trim().toLowerCase()!==email)
  return result
}
