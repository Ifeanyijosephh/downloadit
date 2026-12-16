import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config.ts';
import { pages, questions, type Page } from '../pages.ts';
import { PLATFORMS } from '../platforms.ts';

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function structuredData(page: Page, url: string, image: string) {
  const graph = [
    {
      '@type': 'WebApplication', name: 'DownloadIt', url, image, description: page.description,
      applicationCategory: 'MultimediaApplication', operatingSystem: 'Any',
      browserRequirements: 'Requires JavaScript and an internet connection',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    },
    {
      '@type': 'FAQPage',
      mainEntity: questions.map(([name, text]) => ({
        '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text },
      })),
    },
  ];
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll('<', '\\u003c');
  return '<script type="application/ld+json">' + json + '</script>';
}

function render(template: string, page: Page, cfg: Config) {
  const url = cfg.siteUrl + page.path;
  const image = cfg.siteUrl + '/assets/og-cover.png';
  const fields: Record<string, string> = {
    title: escape(page.title), description: escape(page.description),
    canonical: escape(url), image: escape(image),
    verification: cfg.googleSiteVerification
      ? '<meta name="google-site-verification" content="' + escape(cfg.googleSiteVerification) + '" />' : '',
    schema: page.path === '/' ? structuredData(page, url, image) : '',
    heading: escape(page.heading), intro: escape(page.intro), example: escape(page.example),
    step1: escape(page.steps[0]), step2: escape(page.steps[1]), step3: escape(page.steps[2]),
    badges: PLATFORMS.map(platform => {
      const landing = pages.find(p => p.platform === platform.name);
      const badge = `<img src="${escape(platform.icon)}" width="44" height="44" alt="" loading="lazy" />${escape(platform.label)}`;
      return landing
        ? `<li><a class="card plat" href="${landing.path}">${badge}</a></li>`
        : `<li><span class="card plat">${badge}</span></li>`;
    }).join('\n'),
    faq: questions.map(([question, answer]) =>
      `<details class="card faq"><summary>${escape(question)}</summary><p>${escape(answer)}</p></details>`).join('\n'),
    links: pages.map(p => `<a href="${p.path}"${p === page ? ' aria-current="page"' : ''}>${escape(p.label)}</a>`).join('\n'),
  };
  return template.replace(/{{(\w+)}}/g, (_, key: string) => {
    if (!Object.hasOwn(fields, key)) throw new Error('Unknown page field ' + key);
    return fields[key]!;
  });
}

export function buildPageRouter(cfg: Config) {
  const router = Router({ strict: true, caseSensitive: true });
  const template = readFileSync(join(cfg.publicDir, 'index.html'), 'utf8');
  for (const page of pages) {
    const html = render(template, page, cfg);
    router.get(page.path, (_req, res) => res.set('Cache-Control', 'no-cache').type('html').send(html));
    if (page.path !== '/') router.get(page.path + '/', (_req, res) => res.redirect(301, page.path));
  }

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(page => `  <url>
    <loc>${escape(cfg.siteUrl + page.path)}</loc>
    <lastmod>${page.updated}</lastmod>
    <priority>${page.path === '/' ? '1.0' : '0.8'}</priority>
  </url>`).join('\n')}
</urlset>\n`;
  router.get('/sitemap.xml', (_req, res) => res.type('application/xml').send(sitemap));
  router.get('/robots.txt', (_req, res) =>
    res.type('text/plain').send(`User-agent: *\nAllow: /\nSitemap: ${cfg.siteUrl}/sitemap.xml\n`));
  return router;
}
