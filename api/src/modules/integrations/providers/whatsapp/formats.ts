const MB = 1024 * 1024;

export const formats: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export const mime = (type: string) => type.split(';')[0]?.trim().toLowerCase() ?? '';

export const kind = (type: string) =>
  type.startsWith('image/')
    ? 'image'
    : type.startsWith('audio/')
      ? 'audio'
      : type.startsWith('video/')
        ? 'video'
        : 'document';

export const limit = (type: string) =>
  ({
    image: 5,
    video: 16,
    audio: 16,
    document: 25,
  })[kind(type)] * MB;

export const accepted = (value: string, size?: number) => {
  const type = mime(value);

  return (
    Object.hasOwn(formats, type) &&
    type !== 'image/webp' &&
    (size === undefined || (size > 0 && size <= limit(type)))
  );
};
