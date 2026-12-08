import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import worker from '../cloudflare.mjs';
import { tools } from '../public/catalog.js';
import { escape } from '../public/views.js';
import { indexableRoutes } from '../public/seo.js';

const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
const publicOrigin = 'https://rapvideo.tech';

async function startDemoServer(t) {
  const dir = await mkdtemp(join(tmpdir(), 'santa-seo-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      PUBLIC_ORIGIN: publicOrigin,
      STUDIO_MODE: 'demo',
      STUDIO_STATE_FILE: join(dir, 'state.json'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  t.after(async () => {
    child.kill();
    await closed;
  });

  const origin = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Server startup timed out:\n' + output)), 5000);
    const capture = chunk => {
      output += chunk;
      const match = output.match(/Santa Studio is running on (http:\/\/127\.0\.0\.1:[1-9]\d*)\s/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.once('close', () => {
      clearTimeout(timer);
      reject(new Error('Server exited early:\n' + output));
    });
  });

  return origin;
}

function parseJsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, 'Expected JSON-LD script block');
  return JSON.parse(match[1]);
}

test('server.mjs serves SSR HTML, per-route SEO meta, PFP gallery, Anime PFP page, robots.txt, sitemap.xml, and real 404s', async t => {
  const origin = await startDemoServer(t);

  const homeResponse = await fetch(origin + '/');
  assert.equal(homeResponse.status, 200);
  assert.match(homeResponse.headers.get('content-type') || '', /^text\/html/);
  const homeHtml = await homeResponse.text();
  assert.match(homeHtml, /<title>AI Christmas Photo Generator[^<]*\| Christmas PFP<\/title>/);
  assert.match(homeHtml, /<h1>AI Christmas Photo Generator<\/h1>/);
  assert.match(homeHtml, /<link rel="canonical" href="https:\/\/rapvideo\.tech\/">/);
  assert.match(homeHtml, /<meta name="robots" content="index, follow">/);
  assert.match(homeHtml, /<meta property="og:site_name" content="Christmas PFP">/);
  assert.match(homeHtml, /<meta property="og:image" content="https:\/\/rapvideo\.tech\/assets\/art-1\.webp">/);
  assert.match(homeHtml, /<meta name="twitter:card" content="summary_large_image">/);
  const homeSchema = parseJsonLd(homeHtml);
  assert.ok(homeSchema['@graph'].some(item => item['@type'] === 'Organization' && item.name === 'Christmas PFP'));
  assert.ok(homeSchema['@graph'].some(item => item['@type'] === 'FAQPage'));

  const seenDescriptions = new Set();
  for (const tool of tools) {
    const response = await fetch(`${origin}/${tool.slug}?template=test-param`);
    assert.equal(response.status, 200, `${tool.slug} should return 200`);
    const html = await response.text();
    assert.match(html, new RegExp(`<h1>${escape(tool.title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</h1>`));
    assert.match(html, new RegExp(`<link rel="canonical" href="https://rapvideo\\.tech/${tool.slug}">`));
    const descMatch = html.match(/<meta name="description" content="([^"]+)">/);
    assert.ok(descMatch, `${tool.slug} should have meta description`);
    assert.equal(seenDescriptions.has(descMatch[1]), false, `${tool.slug} meta description should be unique`);
    seenDescriptions.add(descMatch[1]);

    const schema = parseJsonLd(html);
    assert.ok(schema['@graph'].some(item => item['@type'] === 'BreadcrumbList'));
    assert.ok(schema['@graph'].some(item => item['@type'] === 'FAQPage'));
    if (tool.kind === 'video') {
      assert.ok(schema['@graph'].some(item => item['@type'] === 'VideoObject'));
    }
  }

  const addSantaHtml = await (await fetch(origin + '/add-santa-to-photo')).text();
  assert.match(addSantaHtml, /<title>Add Santa to Your Photo – In Your Own Room, No Cutouts \| Christmas PFP<\/title>/);
  assert.match(addSantaHtml, /Do I lose my credit or free photo if a generation fails\?/);

  const pfpMakerHtml = await (await fetch(origin + '/christmas-pfp-maker')).text();
  assert.match(pfpMakerHtml, /Cute Christmas PFP ideas/);
  assert.match(pfpMakerHtml, /Anime Christmas PFP ideas/);
  assert.match(pfpMakerHtml, /Cat &amp; pet Christmas PFP ideas/);
  assert.match(pfpMakerHtml, /Matching Christmas PFP ideas/);
  assert.match(pfpMakerHtml, /Aesthetic Christmas PFP ideas/);

  const animeHtml = await (await fetch(origin + '/christmas-anime-pfp')).text();
  assert.match(animeHtml, /<h1>Christmas Anime PFP Maker – Holiday Anime Profile Pictures<\/h1>/);
  assert.match(animeHtml, /8 styles/);

  for (const noindexPath of ['/login', '/admin/family-review', '/support?result=123']) {
    const response = await fetch(origin + noindexPath);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  }

  const missingResponse = await fetch(origin + '/non-existent-holiday-page');
  assert.equal(missingResponse.status, 404);
  const missingHtml = await missingResponse.text();
  assert.match(missingHtml, /<h1>Page not found<\/h1>/);
  assert.match(missingHtml, /<meta name="robots" content="noindex, nofollow">/);

  const indexRedirect = await fetch(origin + '/index.html', { redirect: 'manual' });
  assert.equal(indexRedirect.status, 301);
  assert.equal(indexRedirect.headers.get('location'), '/');

  const assetResponse = await fetch(origin + '/assets/art-0.webp');
  assert.equal(assetResponse.status, 200);
  assert.equal(assetResponse.headers.get('cache-control'), 'public, max-age=604800');
  await assetResponse.body?.cancel();

  const robotsResponse = await fetch(origin + '/robots.txt');
  assert.equal(robotsResponse.status, 200);
  assert.match(robotsResponse.headers.get('content-type') || '', /^text\/plain/);
  const robotsTxt = await robotsResponse.text();
  assert.match(robotsTxt, /Disallow: \/api\//);
  assert.match(robotsTxt, /Disallow: \/admin\//);
  assert.match(robotsTxt, /Sitemap: https:\/\/rapvideo\.tech\/sitemap\.xml/);

  const sitemapResponse = await fetch(origin + '/sitemap.xml');
  assert.equal(sitemapResponse.status, 200);
  assert.match(sitemapResponse.headers.get('content-type') || '', /^application\/xml/);
  const sitemapXml = await sitemapResponse.text();
  assert.equal(indexableRoutes.length, 19);
  for (const route of indexableRoutes) {
    assert.ok(sitemapXml.includes(`<loc>https://rapvideo.tech${route.path}</loc>`), `sitemap missing ${route.path}`);
  }
  assert.equal(sitemapXml.includes('/login'), false);
  assert.equal(sitemapXml.includes('/admin/family-review'), false);
});

test('cloudflare.mjs Worker renders SSR pages, Anime PFP, robots.txt, sitemap.xml, and 404s', async () => {
  const env = {
    PUBLIC_ORIGIN: publicOrigin,
    ASSETS: {
      async fetch(request) {
        return new Response('asset:' + new URL(request.url).pathname, { status: 200 });
      },
    },
  };

  const pfp = await worker.fetch(new Request('https://rapvideo.tech/christmas-pfp-maker'), env);
  assert.equal(pfp.status, 200);
  const pfpHtml = await pfp.text();
  assert.match(pfpHtml, /<h1>Christmas PFP Maker – Cute, Anime, Cat &amp; Aesthetic Avatars<\/h1>/);
  assert.match(pfpHtml, /<link rel="canonical" href="https:\/\/rapvideo\.tech\/christmas-pfp-maker">/);

  const anime = await worker.fetch(new Request('https://rapvideo.tech/christmas-anime-pfp'), env);
  assert.equal(anime.status, 200);
  const animeHtml = await anime.text();
  assert.match(animeHtml, /<h1>Christmas Anime PFP Maker – Holiday Anime Profile Pictures<\/h1>/);
  assert.match(animeHtml, /<link rel="canonical" href="https:\/\/rapvideo\.tech\/christmas-anime-pfp">/);

  const notFound = await worker.fetch(new Request('https://rapvideo.tech/unknown-route'), env);
  assert.equal(notFound.status, 404);
  const notFoundHtml = await notFound.text();
  assert.match(notFoundHtml, /<h1>Page not found<\/h1>/);

  const robots = await worker.fetch(new Request('https://rapvideo.tech/robots.txt'), env);
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Sitemap: https:\/\/rapvideo\.tech\/sitemap\.xml/);

  const sitemap = await worker.fetch(new Request('https://rapvideo.tech/sitemap.xml'), env);
  assert.equal(sitemap.status, 200);
  const sitemapXml = await sitemap.text();
  assert.match(sitemapXml, /<loc>https:\/\/rapvideo\.tech\/christmas-anime-pfp<\/loc>/);
  assert.match(sitemapXml, /<loc>https:\/\/rapvideo\.tech\/add-santa-to-ring-doorbell<\/loc>/);

  const asset = await worker.fetch(new Request('https://rapvideo.tech/assets/art-1.webp'), env);
  assert.equal(await asset.text(), 'asset:/assets/art-1.webp');
});
