import { handleApi } from './worker/api.mjs';
import { renderRobotsTxt, renderSitemapXml, renderSsrPage } from './public/seo.js';

function securityHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...extra,
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url);
    }

    if (!['GET', 'HEAD'].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }

    const origin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : url.origin;
    if (url.pathname === '/robots.txt') {
      return new Response(request.method === 'HEAD' ? null : renderRobotsTxt(origin), {
        status: 200,
        headers: securityHeaders({
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        }),
      });
    }

    if (url.pathname === '/sitemap.xml') {
      return new Response(request.method === 'HEAD' ? null : renderSitemapXml(origin), {
        status: 200,
        headers: securityHeaders({
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        }),
      });
    }

    if (url.pathname === '/index.html') {
      return Response.redirect(new URL('/' + url.search, origin).href, 301);
    }

    const name = url.pathname.split('/').filter(Boolean).at(-1);
    if (name?.includes('.')) {
      return env.ASSETS.fetch(request);
    }

    const { status, html } = renderSsrPage({
      pathname: url.pathname,
      search: url.search,
      origin,
    });
    return new Response(request.method === 'HEAD' ? null : html, {
      status,
      headers: securityHeaders({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      }),
    });
  },
};
