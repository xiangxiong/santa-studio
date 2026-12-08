import { handleApi } from './worker/api.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url);
    }

    const asset = await env.ASSETS.fetch(request);
    const name = url.pathname.split('/').filter(Boolean).at(-1);
    if (asset.status !== 404 || !['GET', 'HEAD'].includes(request.method) || name?.includes('.')) {
      return asset;
    }
    return env.ASSETS.fetch(new Request(new URL('/', url), { method: request.method }));
  },
};
