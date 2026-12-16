/** The ten supported platforms and the hostnames we accept for each (§9.5). */

export interface Platform {
  name: string;
  label: string;
  icon: string;
  hosts: string[];
}

export const PLATFORMS: Platform[] = [
  { name: 'youtube', label: 'YouTube', icon: '/brands/youtube.jpg', hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'] },
  { name: 'instagram', label: 'Instagram', icon: '/brands/instagram.jpg', hosts: ['instagram.com', 'instagr.am'] },
  { name: 'tiktok', label: 'TikTok', icon: '/brands/tiktok.jpg', hosts: ['tiktok.com'] },
  { name: 'x', label: 'X / Twitter', icon: '/brands/x.jpg', hosts: ['x.com', 'twitter.com', 't.co'] },
  { name: 'facebook', label: 'Facebook', icon: '/brands/facebook.jpg', hosts: ['facebook.com', 'fb.watch', 'fb.com'] },
  { name: 'vimeo', label: 'Vimeo', icon: '/brands/vimeo.jpg', hosts: ['vimeo.com'] },
  { name: 'snapchat', label: 'Snapchat', icon: '/brands/snapchat.jpg', hosts: ['snapchat.com'] },
  { name: 'pinterest', label: 'Pinterest', icon: '/brands/pinterest.jpg', hosts: ['pinterest.com', 'pin.it'] },
  { name: 'reddit', label: 'Reddit', icon: '/brands/reddit.jpg', hosts: ['reddit.com', 'redd.it'] },
  { name: 'linkedin', label: 'LinkedIn', icon: '/brands/linkedin.jpg', hosts: ['linkedin.com', 'lnkd.in'] },
];

const byName = new Map(PLATFORMS.map((p) => [p.name, p]));

/** Subdomain-aware hostname match. Returns the platform or null. */
export function platformForHost(hostname: string): Platform | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  for (const p of PLATFORMS) {
    for (const h of p.hosts) {
      if (host === h || host.endsWith(`.${h}`)) return p;
    }
  }
  return null;
}

export const platformByName = (name: string): Platform | undefined => byName.get(name);
