import type { APIContext } from 'astro';
import { getCollection } from 'astro:content';

const escapeXml = (str: string) =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const toIsoDate = (d: Date) => d.toISOString().slice(0, 10);

export async function GET(context: APIContext) {
  const site = context.site!;
  const now = new Date();
  const posts = (
    await getCollection('blog', ({ data }) => !data.draft && data.pubDate <= now)
  ).sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

  const latestMod = posts.reduce<Date | undefined>((max, post) => {
    const d = post.data.updatedDate ?? post.data.pubDate;
    return !max || d > max ? d : max;
  }, undefined);

  const entries: Array<{ loc: string; lastmod?: string }> = [
    {
      loc: new URL('/blog/', site).toString(),
      lastmod: latestMod ? toIsoDate(latestMod) : undefined,
    },
    ...posts.map((post) => ({
      loc: new URL(`/blog/${post.id}/`, site).toString(),
      lastmod: toIsoDate(post.data.updatedDate ?? post.data.pubDate),
    })),
  ];

  const urls = entries
    .map(({ loc, lastmod }) => {
      const modTag = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : '';
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>${modTag}\n  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
}
