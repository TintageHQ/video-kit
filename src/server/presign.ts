import { AwsClient } from "aws4fetch";

export type S3Config = {
  /** S3 API origin: an R2 account (`r2Endpoint(accountId)`), AWS (`https://s3.<region>.amazonaws.com`), B2, MinIO. */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `auto` for R2. */
  region?: string;
  /** How long a signed link works. Six hours by default: long enough for one sitting, renewed on reload. */
  linkSeconds?: number;
};

/** The S3 API origin of an R2 account, optionally in a jurisdiction such as `eu` or `fedramp`. */
export function r2Endpoint(accountId: string, jurisdiction?: string): string {
  return `https://${accountId}.${jurisdiction ? `${jurisdiction}.` : ""}r2.cloudflarestorage.com`;
}

export type Presigner = (key: string) => Promise<string>;

/** Signs GET links to objects in the bucket, path style, so files go straight from storage to the player. */
export function s3Presigner({ endpoint, bucket, accessKeyId, secretAccessKey, region = "auto", linkSeconds = 6 * 60 * 60 }: S3Config): Presigner {
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region });
  const base = `${endpoint.replace(/\/+$/, "")}/${encodeURIComponent(bucket)}/`;
  return async (key) => {
    const url = new URL(base + key.split("/").map(encodeURIComponent).join("/"));
    url.searchParams.set("X-Amz-Expires", String(linkSeconds));
    return (await client.sign(url, { method: "GET", aws: { signQuery: true } })).url;
  };
}
