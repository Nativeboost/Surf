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
