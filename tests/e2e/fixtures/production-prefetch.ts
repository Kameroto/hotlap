type PrefetchEvidence = {
  scoped: boolean;
  url: string;
  method: string;
  resourceType: string;
  mainFrame: boolean;
  navigation: boolean;
  allowed: boolean;
  rsc?: string;
  prefetch?: string;
  status?: number;
  contentType?: string;
  failure?: string;
};

// Next's production Flight reader can cancel an unused copy of a streamed
// prefetch after receiving HTTP 200. Keep this separate from document redirects.
export function isAllowedRespondedPrefetchAbort(evidence: PrefetchEvidence) {
  const url = URL.parse(evidence.url);
  return !!url && evidence.scoped && evidence.allowed && evidence.mainFrame && !evidence.navigation &&
    !url.username && !url.password && url.origin === 'http://127.0.0.1:3100' &&
    !url.hash && url.pathname !== '/api' && !url.pathname.startsWith('/api/') &&
    url.searchParams.getAll('_rsc').length === 1 && !!url.searchParams.get('_rsc') &&
    evidence.method === 'GET' && evidence.resourceType === 'fetch' &&
    evidence.rsc === '1' && evidence.prefetch === '1' &&
    evidence.status === 200 && evidence.contentType?.split(';')[0] === 'text/x-component' &&
    evidence.failure === 'net::ERR_ABORTED';
}
