import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { getCollection } from 'astro:content';

export async function GET(context: APIContext) {
  const now = new Date();
  const posts = (
    await getCollection('blog', ({ data }) => !data.draft && data.pubDate <= now)
  ).sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

  return rss({
    title: "The Lapsed Academic's Workbench",
    description:
      'Practical notes on self-hosted chess tooling, Linux, astronomy, and local-first software — by Tony Acero.',
    site: context.site!,
    items: posts.map((post) => ({
      title: post.data.title,
      pubDate: post.data.pubDate,
      description: post.data.description,
      link: `/blog/${post.id}/`,
    })),
  });
}
