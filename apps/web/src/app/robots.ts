import type { MetadataRoute } from 'next';

/** Everything past these pages belongs to one person. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: ['/$', '/start'], disallow: '/' } };
}
