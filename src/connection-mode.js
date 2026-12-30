const rows = value => Array.isArray(value) ? value.filter(item => item?.demo !== true) : [];

// Saved demonstrations remain on disk, but cannot become remote resources or results.
export function realDisplayContext(c) {
  const oldDemo = c.mode === 'mock';
  const data = Object.fromEntries(Object.entries(c.data || {}).map(([key,value]) => [key,Array.isArray(value) ? oldDemo ? [] : rows(value) : oldDemo ? key === 'legacyEnvironment' ? null : {} : value]));
  return {...c,data,mode:oldDemo?'legacy':c.mode,reachable:oldDemo?false:c.reachable,stale:oldDemo?true:c.stale,lastSync:oldDemo?null:c.lastSync};
}

export function remoteResourceTiers(c) {
  if (c.mode === 'mock' || c.reachable !== true || c.stale) return [];
  const workers = rows(c.data?.workers);
  const offers = rows(c.data?.offers);
  const values = [
    ...workers.flatMap(worker => rows(worker.gpus).map(gpu => gpu.tier_gib ?? gpu.visible_quota_gib ?? gpu.allocated_gib)),
    ...offers.filter(offer => offer.availability === 'available' || offer.status === 'available').map(offer => offer.tier_gib)
  ];
  return [...new Set(values.filter(value => typeof value === 'number' && Number.isFinite(value) && value > 0))].sort((a,b) => a-b);
}
