// Called only by the internal Worker schedule, never by a customer request.
export async function probeRelease(storage, version, forward) {
  if (!version) return;
  const key = "release-readiness";
  const previous = await storage.get(key);
  const attempts = previous?.version === version ? previous.attempts : 0;
  if ((previous?.version === version && previous.ready) || attempts >= 3) return;
  const state = {version, attempts: attempts + 1, ready:false};
  await storage.put(key, state);
  const started = Date.now();
  try {
    const probe = new Request("https://cms.surf.cards/_health", {
      method:"GET", redirect:"manual", signal:AbortSignal.timeout(90000),
    });
    const response = await forward(probe);
    await response.body?.cancel();
    if (response.status !== 204) throw new Error("Strapi readiness check failed");
    await storage.put(key, {...state, ready:true});
    console.info("Strapi release ready", version, state.attempts, Date.now()-started);
  } catch (error) {
    console.error("Strapi release probe failed", version, state.attempts, Date.now()-started,
      error instanceof Error ? error.name : "unknown");
    throw new Error("Strapi release not ready");
  }
}

// This opt-in job has no HTTP entry point. A staged check lasts up to 15
// minutes and is claimed once, independent of deposits and release probes.
export async function probePilot(storage, setting, read, now = Date.now()) {
  const parts = /^(\d{10}):\d{4}:\d{1,8}:\d{1,4}:\d{1,8}$/.exec(setting ?? "")
  if (!parts) return
  const until = Number(parts[1]) * 1000
  if (until <= now || until - now > 900000) return
  const claimed = await storage.transaction(async tx => {
    if ((await tx.get("pilot-readiness-until")) >= until) return false
    await tx.put("pilot-readiness-until", until)
    return true
  })
  if (!claimed) return
  try {
    const result = await read()
    return publicFlags(result)
  } catch {
    return { unavailable:true }
  }
}

function publicFlags(result) {
    const fields = result?.cmsUnavailable === true
      ? ["cmsUnavailable","cmsResponded","cmsNotFound","cmsNotReady","cmsInvalid",
        "redirected","invalidJson","liveKey","signingConfigured","balanceRead","cardListRead","rejected",
        "forbidden","restricted","rateLimited","transportFailure","termsAvailable","priceMatch",
        "topUpMatch","issueFunds","issueQuota","suffixActive","priorEmailMatch","noIssuerDuplicate"]
      : ["balanceRead","cardListRead","priorLinked","noIssuerDuplicate","noLocalOrders",
      "invitation","termsMatch","issueFunds","issueQuota","ledgerSchema","receiving"]
    // Worker and container versions may roll out at different times. Never
    // infer a listing or the absence of a duplicate from an older response.
    const catalogFlags = ["dualInvitation","flexListed","businessListed","invitedActive","invitedOther"]
    if (!result?.cmsUnavailable && catalogFlags.some(field => Object.hasOwn(result ?? {}, field)))
      fields.push(...catalogFlags)
    if (!result?.cmsUnavailable && Object.hasOwn(result ?? {}, "mailRoute"))
      fields.push("mailRoute","mailVerified")
    if (!result?.cmsUnavailable && Object.hasOwn(result ?? {}, "businessKeyBound"))
      fields.push("keyMaskMatches","keyOwnerMatches","businessKeyBound","issuerHookLoaded","issueCapsReady")
    if (!result?.cmsUnavailable && Object.hasOwn(result ?? {}, "topUpLimitsReady"))
      fields.push("businessEnabled","topUpLimitsReady")
    const receivingFlags = ["tronReaderReady","tronHistoryReady","ledgerEnabled","businessPilotOn"]
    if (!result?.cmsUnavailable && receivingFlags.some(field => Object.hasOwn(result ?? {}, field)))
      fields.push(...receivingFlags)
    const checkoutFlags = ["scorechainConfigured","scorechainTronFull","issueConfigured",
      "businessFundingConfigured","businessQuoteAvailable"]
    if (!result?.cmsUnavailable && checkoutFlags.some(field => Object.hasOwn(result ?? {}, field)))
      fields.push(...checkoutFlags)
    if (!result || !fields.every(field => typeof result[field] === "boolean")) throw Error()
    return Object.fromEntries(fields.map(field => [field,result[field]]))
}

// Emit from the scheduled event itself. RPC logs from a separate Durable
// Object may be absent from a tail of the invoking Worker version.
export async function reportPilot(run, log = console.info, bindings) {
  let status
  try {
    const result = await run()
    if (result === undefined) return
    status = publicFlags(result)
  } catch {
    status = { unavailable:true }
  }
  // Even if the CMS is unreachable, distinguish a conflicting signup invite
  // from missing operator configuration. Never log identifiers or credentials.
  if (bindings) {
    const invited = bindings.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase()
    const previous = bindings.SURF_FLEX_PILOT_EMAIL?.toLowerCase()
    status.businessPinned = /^[^\s@]+@[^\s@]+$/.test(invited ?? '') &&
      /^surf-account-[1-9]\d*$/.test(bindings.SURF_BUSINESS_PILOT_SUBJECT ?? '')
    status.overlappingPaidInvite = !!invited && invited === bindings.SURF_PAID_PILOT_EMAIL?.toLowerCase()
    status.separatePrior = !!previous && previous !== invited
  }
  log("Surf issuer readiness " + JSON.stringify(status))
}
