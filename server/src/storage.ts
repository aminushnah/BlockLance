import { randomUUID } from "node:crypto";
import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import jwt from "jsonwebtoken";
import multer from "multer";
import { env } from "./config.js";
import { fail } from "./http.js";

const s3 = new S3Client({
  region: env.S3_REGION,
  endpoint: env.S3_ENDPOINT,
  forcePathStyle: !!env.S3_ENDPOINT,
  credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
});

export async function ensureBucket() {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
  }
}

export const upload = (maxMb: number, maxFiles: number) =>
  multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMb * 1024 * 1024, files: maxFiles } });

const PNG = [0x89, 0x50, 0x4e, 0x47];
const JPG = [0xff, 0xd8, 0xff];
const ZIP = [0x50, 0x4b];
const starts = (b: Buffer, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

// Extension -> served MIME type and magic-byte check. The browser-supplied type is never trusted.
const TYPES: Record<string, [string, (b: Buffer) => boolean]> = {
  pdf: ["application/pdf", (b) => b.subarray(0, 5).toString() === "%PDF-"],
  zip: ["application/zip", (b) => starts(b, ZIP)],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", (b) => starts(b, ZIP)],
  doc: ["application/msword", (b) => starts(b, [0xd0, 0xcf, 0x11, 0xe0])],
  jpg: ["image/jpeg", (b) => starts(b, JPG)],
  jpeg: ["image/jpeg", (b) => starts(b, JPG)],
  png: ["image/png", (b) => starts(b, PNG)],
  mp4: ["video/mp4", (b) => b.subarray(4, 8).toString() === "ftyp"],
};

export async function store(file: Express.Multer.File, folder: string, allowed = Object.keys(TYPES)) {
  const name = Buffer.from(file.originalname, "latin1").toString("utf8").replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(-120);
  const ext = name.split(".").pop()!.toLowerCase();
  const type = allowed.includes(ext) ? TYPES[ext] : undefined;
  if (!type || !type[1](file.buffer)) fail(400, `${name}: allowed types are ${allowed.join(", ").toUpperCase()}`);
  const key = `${folder}/${randomUUID()}.${ext}`;
  await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: file.buffer, ContentType: type![0] }));
  return { key, name, size: file.size, mime: type![0] };
}

export const presign = (key: string, name?: string, seconds = 300) =>
  getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      ResponseContentDisposition: name ? `inline; filename*=UTF-8''${encodeURIComponent(name)}` : undefined,
    }),
    { expiresIn: seconds },
  );

/**
 * S3 SigV4 URLs cannot live longer than 7 days, so the 30-day link is our own signed token
 * that redirects to a short-lived S3 URL each time it is opened.
 */
export const shareLink = (key: string, name: string) =>
  `${env.PUBLIC_API_URL}/api/files/${jwt.sign({ key, name }, env.FILE_LINK_SECRET, { expiresIn: "30d" })}`;

export const readShareToken = (token: string) => jwt.verify(token, env.FILE_LINK_SECRET) as { key: string; name: string };
