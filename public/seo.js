import { tools } from './catalog.js';
import {
  artwork,
  escape,
  familyReviewSlug,
  faqEntriesFor,
  getTool,
  landing,
  packs,
  renderPage,
  styleFor,
} from './views.js';

const siteName = 'Christmas PFP';
const siteTagline = 'AI Christmas Photo Generator';
const lastUpdatedDate = '2026-12-09';

const staticPages = {
  pricing: {
    title: 'Holiday Photo Pack Pricing',
    description: 'See Christmas PFP photo pack pricing. Try your first holiday photo free, or buy 1, 3 or 12 watermark-free 2K photo credits with a one-time payment.',
    indexable: true,
    priority: '0.8',
    changefreq: 'weekly',
    heroArt: 1,
  },
  models: {
    title: 'AI Models and Providers',
    description: 'Inspect the AI image and video models and safety screening providers powering Christmas PFP across demo and live generation modes.',
    indexable: true,
    priority: '0.6',
    changefreq: 'monthly',
    heroArt: 11,
  },
  support: {
    title: 'Contact and Support',
    description: 'Contact Christmas PFP support, report generated media, appeal a moderation decision, or check the status of your private support ticket.',
    indexable: true,
    priority: '0.5',
    changefreq: 'monthly',
    heroArt: 1,
  },
  privacy: {
    title: 'Privacy Policy',
    description: 'How Christmas PFP handles session cookies, Google sign-in, uploaded photos, safety screening, support tickets and payment information.',
    indexable: true,
    priority: '0.4',
    changefreq: 'monthly',
    heroArt: 1,
  },
  terms: {
    title: 'Terms of Service',
    description: 'Terms governing your use of Christmas PFP to create, edit and download holiday portraits, 1:1 avatars, greeting cards and Santa videos.',
    indexable: true,
    priority: '0.4',
    changefreq: 'monthly',
    heroArt: 1,
  },
  refunds: {
    title: 'Refund Policy',
    description: 'How Christmas PFP handles failed AI generations, automatic credit restoration, demo previews and live payment refund requests.',
    indexable: true,
    priority: '0.4',
    changefreq: 'monthly',
    heroArt: 1,
  },
  dmca: {
    title: 'Copyright and Takedowns',
    description: 'How to submit a copyright or trademark takedown notice for material associated with Christmas PFP.',
    indexable: true,
    priority: '0.4',
    changefreq: 'monthly',
    heroArt: 1,
  },
  'content-policy': {
    title: 'Content Safety and Acceptable Use Policy',
    description: 'Content safety standards, photo consent requirements, automated screening and reporting rules for Christmas PFP.',
    indexable: true,
    priority: '0.4',
    changefreq: 'monthly',
    heroArt: 1,
  },
  login: {
    title: 'Sign in',
    description: 'Sign in to Christmas PFP to manage your photo credits, saved generation requests and order history.',
    indexable: false,
    heroArt: 1,
  },
  [familyReviewSlug]: {
    title: 'Photo Review',
    description: 'Internal moderation queue for Christmas PFP photo reviews.',
    indexable: false,
    heroArt: 1,
  },
};

export const indexableRoutes = [
  { path: '/', priority: '1.0', changefreq: 'weekly' },
  ...tools.map(tool => ({ path: '/' + tool.slug, priority: '0.9', changefreq: 'weekly' })),
  ...Object.entries(staticPages)
    .filter(([, info]) => info.indexable)
    .map(([slug, info]) => ({ path: '/' + slug, priority: info.priority, changefreq: info.changefreq })),
];

export function normalizeSlug(pathname) {
  return String(pathname || '/').replace(/^\/+|\/+$/g, '');
}

export function resolveRoute(pathname) {
  const slug = normalizeSlug(pathname);
  if (!slug) {
    return { status: 200, indexable: true, slug: '', canonicalPath: '/', tool: landing, pageType: 'home' };
  }
  const tool = getTool(slug);
  if (tool) {
    return { status: 200, indexable: true, slug, canonicalPath: '/' + slug, tool, pageType: 'tool' };
  }
  if (Object.hasOwn(staticPages, slug)) {
    const info = staticPages[slug];
    return { status: 200, indexable: info.indexable, slug, canonicalPath: '/' + slug, tool: null, pageType: slug, info };
  }
  return { status: 404, indexable: false, slug, canonicalPath: '', tool: null, pageType: 'not_found' };
}

function buildFaqSchema(tool) {
  return {
    '@type': 'FAQPage',
    mainEntity: faqEntriesFor(tool).map(([question, answer]) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: answer,
      },
    })),
  };
}

function buildBreadcrumbSchema(origin, tool, route) {
  const items = [{ '@type': 'ListItem', position: 1, name: siteTagline, item: origin + '/' }];
  if (tool?.kind === 'doorbell') {
    items.push({ '@type': 'ListItem', position: 2, name: 'Add Santa to Photo', item: origin + '/add-santa-to-photo' });
    items.push({ '@type': 'ListItem', position: 3, name: 'Doorbell Camera', item: origin + route.canonicalPath });
  } else if (tool?.kind === 'anime') {
    items.push({ '@type': 'ListItem', position: 2, name: 'Christmas PFP Maker', item: origin + '/christmas-pfp-maker' });
    items.push({ '@type': 'ListItem', position: 3, name: 'Anime PFP', item: origin + route.canonicalPath });
  } else if (tool) {
    const name = tool.kind === 'santa' ? 'Add Santa to Your Photo' : tool.kind === 'video' ? 'Personalized Santa Video' : tool.title.split(' – ')[0];
    items.push({ '@type': 'ListItem', position: 2, name, item: origin + route.canonicalPath });
  } else if (route.info) {
    items.push({ '@type': 'ListItem', position: 2, name: route.info.title, item: origin + route.canonicalPath });
  }
  return { '@type': 'BreadcrumbList', itemListElement: items };
}

function buildJsonLd(route, origin, meta) {
  if (!route.indexable) return [];
  const orgId = origin + '/#organization';
  const graph = [];

  if (route.pageType === 'home') {
    graph.push(
      {
        '@type': 'Organization',
        '@id': orgId,
        name: siteName,
        url: origin + '/',
        logo: origin + '/assets/icon.svg',
      },
      {
        '@type': 'WebSite',
        '@id': origin + '/#website',
        name: siteName,
        alternateName: siteTagline,
        url: origin + '/',
        publisher: { '@id': orgId },
      },
      {
        '@type': 'SoftwareApplication',
        name: `${siteName} – ${siteTagline}`,
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Web',
        url: origin + '/',
        image: meta.ogImage,
        description: meta.description,
        publisher: { '@id': orgId },
        offers: {
          '@type': 'AggregateOffer',
          priceCurrency: 'USD',
          lowPrice: '0.00',
          highPrice: '9.90',
          offerCount: 4,
        },
      },
      buildFaqSchema(route.tool),
    );
  } else if (route.pageType === 'tool' && route.tool) {
    const tool = route.tool;
    graph.push(
      {
        '@type': 'WebApplication',
        name: tool.title,
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Web',
        url: meta.canonicalUrl,
        image: meta.ogImage,
        description: meta.description,
        offers: tool.kind === 'video'
          ? { '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: '4.99', highPrice: '9.99', offerCount: 2 }
          : { '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: '0.00', highPrice: '9.90', offerCount: 4 },
      },
      buildBreadcrumbSchema(origin, tool, route),
      buildFaqSchema(tool),
    );
    if (tool.kind === 'video') {
      graph.push({
        '@type': 'VideoObject',
        name: tool.title,
        description: meta.description,
        thumbnailUrl: origin + artwork(11),
        contentUrl: origin + '/assets/santa-preview.webm',
        uploadDate: `${lastUpdatedDate}T00:00:00Z`,
      });
    }
  } else if (route.pageType === 'pricing') {
    graph.push(
      {
        '@type': 'WebPage',
        name: meta.title,
        url: meta.canonicalUrl,
        description: meta.description,
        mainEntity: {
          '@type': 'OfferCatalog',
          name: 'Christmas PFP Photo Packs',
          itemListElement: packs.map(pack => ({
            '@type': 'Offer',
            name: pack.title,
            priceCurrency: 'USD',
            price: pack.price.replace('$', ''),
            url: meta.canonicalUrl,
          })),
        },
      },
      buildBreadcrumbSchema(origin, null, route),
    );
  } else {
    graph.push(
      {
        '@type': 'WebPage',
        name: meta.title,
        url: meta.canonicalUrl,
        description: meta.description,
      },
      buildBreadcrumbSchema(origin, null, route),
    );
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}

export function pageMetadata(pathname, origin = '', search = '') {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const route = resolveRoute(pathname);
  const query = new URLSearchParams(search);

  let title;
  let description;
  let heroArt = 1;
  let imageAlt = 'AI generated Christmas portrait sample';
  let indexable = route.indexable;

  if (route.pageType === 'home') {
    title = `${siteTagline} – From Selfie or Family Photo | ${siteName}`;
    description = 'Merge separate selfies into a Christmas family photo, add Santa to your own living room without cutouts, or craft a 1:1 holiday PFP. First photo free.';
    heroArt = 1;
    imageAlt = 'Christmas family portrait created from everyday photos';
  } else if (route.pageType === 'tool' && route.tool) {
    title = `${route.tool.title} | ${siteName}`;
    description = route.tool.seoDescription || route.tool.description;
    heroArt = route.tool.hero.at(-1) ?? 1;
    imageAlt = `${route.tool.title} preview`;
  } else if (route.info) {
    title = `${route.info.title} | ${siteName}`;
    description = route.info.description;
    heroArt = route.info.heroArt ?? 1;
    if (route.pageType === 'support' && (query.has('result') || query.has('ticket'))) {
      indexable = false;
    }
  } else {
    title = `Page Not Found | ${siteName}`;
    description = `The requested page could not be found on ${siteName}.`;
    indexable = false;
  }

  const slugPath = normalizeSlug(pathname);
  const canonicalPath = route.canonicalPath || (slugPath ? '/' + slugPath : '/');
  const canonicalUrl = cleanOrigin ? cleanOrigin + (route.canonicalPath || canonicalPath) : (route.canonicalPath || canonicalPath);
  const ogImage = (cleanOrigin || '') + artwork(heroArt);
  const robots = indexable ? 'index, follow' : 'noindex, nofollow';

  const meta = {
    status: route.status,
    indexable,
    robots,
    title,
    description,
    canonicalUrl: route.status === 200 ? canonicalUrl : '',
    ogImage,
    imageAlt,
    route,
  };
  meta.jsonLd = buildJsonLd(route, cleanOrigin, meta);
  return meta;
}

function serializeJsonLd(data) {
  if (!data || (Array.isArray(data) && !data.length)) return '';
  const safeJson = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `\n<script type="application/ld+json">${safeJson}</script>`;
}

export function renderHtmlDocument({ pathname, search = '', origin = '', bodyHtml }) {
  const meta = pageMetadata(pathname, origin, search);
  const canonicalTag = meta.canonicalUrl ? `\n<link rel="canonical" href="${escape(meta.canonicalUrl)}">` : '';
  const ogUrlTag = meta.canonicalUrl ? `\n<meta property="og:url" content="${escape(meta.canonicalUrl)}">` : '';
  const jsonLdTag = serializeJsonLd(meta.jsonLd);

  const html = `<!doctype html>
<html lang="en">
<head>
<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-55KPMNXD"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#123c30">
<meta name="robots" content="${meta.robots}">
<meta name="description" content="${escape(meta.description)}">
<title>${escape(meta.title)}</title>${canonicalTag}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${siteName}">
<meta property="og:title" content="${escape(meta.title)}">
<meta property="og:description" content="${escape(meta.description)}">${ogUrlTag}
<meta property="og:image" content="${escape(meta.ogImage)}">
<meta property="og:image:alt" content="${escape(meta.imageAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escape(meta.title)}">
<meta name="twitter:description" content="${escape(meta.description)}">
<meta name="twitter:image" content="${escape(meta.ogImage)}">
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">${jsonLdTag}
<script type="module" src="/main.js"></script>
</head>
<body>
<div id="app">${bodyHtml}</div>
<div id="dialog-layer"></div>
</body>
</html>`;

  return { status: meta.status, html, meta };
}

export function renderSsrPage({ pathname, search = '', origin = '' }) {
  const route = resolveRoute(pathname);
  const query = new URLSearchParams(search);
  const selectedStyle = route.tool ? styleFor(route.tool, query.get('template')) : null;
  const bodyHtml = renderPage(route.slug, route.tool, selectedStyle, null, null, search);
  return renderHtmlDocument({ pathname, search, origin, bodyHtml });
}

export function renderRobotsTxt(origin = '') {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const lines = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /admin/',
    'Disallow: /login',
  ];
  if (cleanOrigin) lines.push('', `Sitemap: ${cleanOrigin}/sitemap.xml`);
  return lines.join('\n') + '\n';
}

export function renderSitemapXml(origin = '') {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const urls = indexableRoutes.map(({ path, priority, changefreq }) => `  <url>
    <loc>${escape(cleanOrigin + path)}</loc>
    <lastmod>${lastUpdatedDate}</lastmod>
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}
