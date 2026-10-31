/** A file in a message. The browser loads it from `/api/attachments/<id>`. */
export interface Attachment {
  id: string;
  fileName: string;
  contentType: string;
  /** In bytes. */
  size: number;
  /** For an image: the size in pixels, so that the chat can keep the space before the image loads. */
  width: number | null;
  height: number | null;
}

export interface CreateUploadRequest {
  conversationId: string;
  fileName: string;
  contentType: string;
  size: number;
  width?: number;
  height?: number;
}

export interface CreateUploadResponse {
  attachment: Attachment;
  /** Send the file to this address with PUT, before it expires. */
  uploadUrl: string;
  /** Send these headers with the PUT. The address is signed for them. */
  uploadHeaders: Record<string, string>;
}

export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const MESSAGE_MAX_ATTACHMENTS = 10;
export const FILE_NAME_MAX_LENGTH = 200;

/** Images that the chat shows. SVG is not in the list, because an SVG file can contain scripts. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

/** Videos that the chat plays. */
export const VIDEO_TYPES = ['video/mp4', 'video/webm'] as const;

/** All the file types that users can send. */
export const ATTACHMENT_TYPES: readonly string[] = [
  ...IMAGE_TYPES,
  ...VIDEO_TYPES,
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
];

export const isImageType = (contentType: string): boolean =>
  (IMAGE_TYPES as readonly string[]).includes(contentType);

export const isVideoType = (contentType: string): boolean =>
  (VIDEO_TYPES as readonly string[]).includes(contentType);
