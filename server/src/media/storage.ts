import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface StorageOptions {
  /** The S3 address that the server uses. */
  endpoint: string;
  /** The S3 address in the links for browsers. It can be different, for example behind a proxy. */
  publicUrl: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const UPLOAD_EXPIRY_SECONDS = 5 * 60;
/** Download links are signed at the start of each hour, so that the browser can keep the file in its cache. */
const DOWNLOAD_WINDOW_MS = 60 * 60 * 1000;
const DOWNLOAD_EXPIRY_SECONDS = 2 * 60 * 60;

function client(options: StorageOptions, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: options.region,
    // Bucket in the path (http://host/bucket/key), as S3-compatible servers expect.
    forcePathStyle: true,
    // The default checksums of the AWS SDK break uploads to SeaweedFS (BadDigest).
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
  });
}

/** Encodes a file name for Content-Disposition, also for names with characters outside ASCII. */
function disposition(kind: 'inline' | 'attachment', fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * Stores files in an S3-compatible bucket. Browsers upload and download with signed links,
 * so that the files do not go through the server.
 */
export function createStorage(options: StorageOptions) {
  const { bucket } = options;
  const s3 = client(options, options.endpoint);
  // Signs links for the public address. Signing needs no network connection.
  const signer = client(options, options.publicUrl);

  return {
    /** Creates the bucket when it does not exist. */
    async ensureBucket(): Promise<void> {
      try {
        await s3.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch (err) {
        if (!(err instanceof S3ServiceException) || err.$metadata.httpStatusCode !== 404) throw err;
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    },

    /**
     * A link for one PUT upload. The signature includes the type and the size,
     * so the storage refuses a file with another type or size.
     */
    uploadUrl(key: string, file: { contentType: string; size: number }): Promise<string> {
      return getSignedUrl(
        signer,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: file.contentType,
          ContentLength: file.size,
        }),
        {
          expiresIn: UPLOAD_EXPIRY_SECONDS,
          signableHeaders: new Set(['content-type', 'content-length']),
        },
      );
    },

    /**
     * A download link. The type and the file name come from the caller, not from the stored file.
     * With inline: false, the browser downloads the file instead of showing it.
     */
    downloadUrl(
      key: string,
      file: { contentType: string; fileName: string; inline: boolean },
      now = new Date(),
    ): Promise<string> {
      const signingDate = new Date(
        Math.floor(now.getTime() / DOWNLOAD_WINDOW_MS) * DOWNLOAD_WINDOW_MS,
      );
      return getSignedUrl(
        signer,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentType: file.contentType,
          ResponseContentDisposition: disposition(
            file.inline ? 'inline' : 'attachment',
            file.fileName,
          ),
        }),
        { expiresIn: DOWNLOAD_EXPIRY_SECONDS, signingDate },
      );
    },

    /** @returns The size and type of a stored file, or null when the file does not exist. */
    async stat(key: string): Promise<{ size: number; contentType: string } | null> {
      try {
        const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: head.ContentLength ?? 0, contentType: head.ContentType ?? '' };
      } catch (err) {
        if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404) return null;
        throw err;
      }
    },

    /** Deletes a file. A file that does not exist is not an error. */
    async remove(key: string): Promise<void> {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}

export type Storage = ReturnType<typeof createStorage>;
