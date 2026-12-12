import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { getCollection } from 'astro:content';

export async function GET(context: APIContext) {
  const now = new Date();
  const posts = (
    await getCollection('blog', ({ data }) => !data.draft && data.pubDate <= now)
  ).sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

  return rss({
    title: 'Tony Acero — Blog',
    description: 'Notes on self-hosted chess tooling, open-source databases, Linux, and local AI workflows.',
    site: context.site!,
    items: posts.map((post) => ({
      title: post.data.title,
      pubDate: post.data.pubDate,
      description: post.data.description,
      link: `/blog/${post.id}/`,
    })),
  });
}
