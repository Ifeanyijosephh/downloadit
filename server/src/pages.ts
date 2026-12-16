export interface Page {
  path: string;
  platform?: string;
  label: string;
  title: string;
  description: string;
  heading: string;
  intro: string;
  example: string;
  steps: [string, string, string];
  updated: string;
}

// Update the affected dates when the published content changes.
export const pages: Page[] = [
  {
    path: '/', label: 'All platforms', updated: '2026-12-16',
    title: 'Free Online Video Downloader for MP4 & MP3 | DownloadIt',
    description: 'Save public videos from TikTok, Instagram, X, Facebook and more. Paste a link, preview the video and download MP4 or MP3 without signing up.',
    heading: 'Download public videos and audio',
    intro: 'Paste a public link to preview the video, then save it as MP4 or MP3.',
    example: 'https://www.youtube.com/watch?v=…',
    steps: [
      'Copy the link to a public video from one of the supported platforms.',
      'Paste the link and select Get video. Check the title and duration in the preview.',
      'Select Video for an MP4 or Audio for an MP3 when available.',
    ],
  },
  {
    path: '/twitter-video-downloader', platform: 'x', label: 'X / Twitter', updated: '2026-12-16',
    title: 'X (Twitter) Video Downloader for MP4 & MP3 | DownloadIt',
    description: 'Paste a public X or Twitter post URL to preview the attached video. Download the clip as an MP4 or save the audio as an MP3 without an account.',
    heading: 'X (Twitter) video downloader',
    intro: 'Save the video from a public post as an MP4, or keep just the audio as an MP3.',
    example: 'https://x.com/username/status/…',
    steps: [
      'Open the post that contains the video on X. Select Share, then Copy link.',
      'Paste the x.com or twitter.com link and select Get video. Use the original post if a quote has no video.',
      'Check the clip in the preview. Choose Video for MP4 or Audio for MP3.',
    ],
  },
  {
    path: '/tiktok-video-downloader', platform: 'tiktok', label: 'TikTok', updated: '2026-12-16',
    title: 'TikTok Video Downloader for MP4 & MP3 | DownloadIt',
    description: 'Copy a public TikTok link to preview the clip and save it as an MP4 video or MP3 audio file. Works with TikTok share links on mobile and desktop.',
    heading: 'TikTok video downloader',
    intro: 'Paste a TikTok share link to save a public clip or its audio.',
    example: 'https://www.tiktok.com/@creator/video/…',
    steps: [
      'On the TikTok video, tap Share and choose Copy link. You can also copy the video URL in your browser.',
      'Paste the link and select Get video. Check the creator and clip duration while the preview loads.',
      'Choose Video for MP4 or Audio for MP3. Keep this tab open if TikTok pauses the transfer.',
    ],
  },
  {
    path: '/instagram-reels-downloader', platform: 'instagram', label: 'Instagram Reels', updated: '2026-12-16',
    title: 'Instagram Reels & Video Downloader | DownloadIt',
    description: 'Save public Instagram Reels and video posts as MP4 files. Paste a Reel link, preview the clip and choose video or MP3 audio when available.',
    heading: 'Instagram Reels and video downloader',
    intro: 'Preview a public Reel or video post and save a copy to your device.',
    example: 'https://www.instagram.com/reel/…',
    steps: [
      'Open a public Reel or video post in Instagram. Tap the share icon and choose Copy link.',
      'Paste the Reel or post URL and select Get video. A profile link alone won’t identify the clip.',
      'Check the preview and choose Video to save the MP4. Choose Audio if you only need the sound.',
    ],
  },
  {
    path: '/facebook-video-downloader', platform: 'facebook', label: 'Facebook', updated: '2026-12-16',
    title: 'Facebook Video Downloader for Public Videos | DownloadIt',
    description: 'Download public Facebook videos and Reels as MP4 files. Copy the video link, check the preview and save the clip on your phone or computer.',
    heading: 'Facebook video downloader',
    intro: 'Save a public Facebook video or Reel that can be watched without signing in.',
    example: 'https://www.facebook.com/watch/?v=…',
    steps: [
      'Open the Facebook video or Reel and select Share, then Copy link. Check that its audience is Public.',
      'Paste the video link and select Get video. Posts limited to friends or private groups won’t work.',
      'Confirm the title in the preview. Select Video to save the MP4 or Audio for an available MP3.',
    ],
  },
];

export const questions = [
  ['Is DownloadIt free?', 'Yes. You can download public videos without creating an account. Sponsored links are optional.'],
  ['Which formats can I save?', 'Video saves an MP4 file. When audio is available, Audio saves an MP3 file.'],
  ['Can I download private videos?', 'No. DownloadIt only handles public content available without a login. Only save content you have the right to download.'],
  ['Why does a public video sometimes fail?', 'A platform may restrict access or pause a transfer. Check that the link opens without signing in and try again later.'],
] as const;
