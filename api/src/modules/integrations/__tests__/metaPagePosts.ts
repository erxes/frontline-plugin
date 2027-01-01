import { z } from 'zod';

const POST = {
  id: 'page-1_post-9',
  message: 'New blue jackets are in',
  permalink_url: 'https://www.facebook.com/page-1/posts/9',
  full_picture: 'https://cdn.example.com/jacket.jpg',
  created_time: '2025-11-15T04:00:00+0000',
};

/** The photos a post published with several of them shows. */
const ALBUM = ['front', 'back', 'sleeve'].map((side) => `https://cdn.example.com/${side}.jpg`);

const ALBUM_POST = {
  ...POST,
  id: 'page-1_post-8',
  message: 'Blue jackets from every side',
  full_picture: ALBUM[0],
  attachments: {
    data: [
      {
        media: { image: { src: ALBUM[0] } },
        subattachments: { data: ALBUM.map((src) => ({ media: { image: { src } } })) },
      },
    ],
  },
};

const Unpublished = z.object({ url: z.string(), published: z.literal(false) });

/** What the Graph API answers about the posts of the page `page-1`; undefined for other calls. */
export const postsApi = (path: string, body: unknown) => {
  if (path === POST.id) return POST;

  if (path === ALBUM_POST.id) return ALBUM_POST;

  if (path === 'page-1/published_posts')
    return {
      data: [POST, ALBUM_POST],
      paging: { cursors: { after: 'cursor-2' }, next: 'https://next' },
    };

  // A photo kept off the page until a post attaches it: its id only, `photo-<its file's name>`.
  const unpublished = Unpublished.safeParse(body);

  if (path === 'page-1/photos' && unpublished.success)
    return { id: `photo-${/([^/.]+)\.\w+$/.exec(unpublished.data.url)?.[1]}` };

  if (path === 'page-1/feed' || path === 'page-1/photos')
    return { id: 'page-1_post-new', post_id: 'page-1_post-new' };

  return undefined;
};
