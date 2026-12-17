import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const BUCKET = "product-images";
const allowed = new Map([
  ["image/jpeg","jpg"],
  ["image/png","png"],
  ["image/webp","webp"],
]);

export async function createProductUpload({ contentType, size }) {
  const extension = allowed.get(contentType);
  if (!extension) throw new Error("Format accepté : JPG, PNG ou WebP.");
  if (!Number.isFinite(size) || size < 1 || size > 5 * 1024 * 1024) {
    throw new Error("L'image doit peser 5 Mo maximum.");
  }
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Les identifiants Neon Object Storage ne sont pas configurés.");
  }
  const key = `products/${crypto.randomUUID()}.${extension}`;
  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ContentType: contentType,
    CacheControl: "public, max-age=31536000, immutable",
  });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
  return {
    key,
    uploadUrl,
    publicUrl: `${endpoint.replace(/\/$/,"")}/${BUCKET}/${key}`,
    headers: { "Content-Type": contentType },
  };
}

/** Authenticated account photo upload; the caller is restricted to its own user ID. */
export async function createProfilePhotoUpload({ userId, contentType, size }) {
  const extension = allowed.get(contentType);
  if (!extension) throw new Error("Photo acceptée : JPG, PNG ou WebP.");
  if (!Number.isFinite(size) || size < 1 || size > 5 * 1024 * 1024) throw new Error("La photo doit peser 5 Mo maximum.");
  if (!/^[0-9a-f-]{36}$/i.test(String(userId || ""))) throw new Error("Compte invalide.");
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) throw new Error("Les identifiants Neon Object Storage ne sont pas configurés.");
  const key = "profiles/" + userId + "/avatar-" + crypto.randomUUID() + "." + extension;
  const client = new S3Client({ region, endpoint, forcePathStyle: true, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  const command = new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType, CacheControl: "public, max-age=31536000, immutable" });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
  return { key, uploadUrl, publicUrl: endpoint.replace(/\/$/, "") + "/" + BUCKET + "/" + key, headers: { "Content-Type": contentType } };
}

/** Accept only public HTTPS image URLs returned by Openverse. */
function safeOpenverseImageUrl(value) {
  try {
    const url = new URL(String(value || ""));
    const rawHost = url.hostname.toLowerCase();
    // Node keeps brackets around IPv6 literals in URL.hostname. Reject IPv6 literals entirely:
    // trusted image CDNs use DNS hostnames, and this avoids ULA, loopback and link-local bypasses.
    const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
    if (url.protocol !== "https:" || url.username || url.password) return "";
    if (host.includes(":")) return "";
    if (
      host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
      /^0\./.test(host) || /^10\./.test(host) || /^127\./.test(host) ||
      /^169\.254\./.test(host) || /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) return "";
    return url.toString();
  } catch {
    return "";
  }
}

/** Retrieve an image while validating each redirect and the actual response type. */
async function fetchOpenverseImage(candidateUrl) {
  let currentUrl = safeOpenverseImageUrl(candidateUrl);
  if (!currentUrl) return null;
  for (let hop = 0; hop < 4; hop += 1) {
    let response;
    try {
      response = await fetch(currentUrl, {
        headers: { Accept: "image/jpeg,image/png,image/webp" },
        signal: AbortSignal.timeout(7000),
        redirect: "manual",
      });
    } catch {
      return null;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) return null;
      try {
        currentUrl = safeOpenverseImageUrl(new URL(location, currentUrl).toString());
      } catch {
        return null;
      }
      if (!currentUrl) return null;
      continue;
    }
    if (!response.ok) return null;
    const contentType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const extension = allowed.get(contentType);
    if (!extension) return null;
    const declaredSize = Number(response.headers.get("content-length") || 0);
    if (declaredSize > 5 * 1024 * 1024) return null;
    const maxBytes = 5 * 1024 * 1024;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const buffer = Buffer.allocUnsafe(maxBytes);
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value?.byteLength) continue;
        if (totalBytes + value.byteLength > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        buffer.set(value, totalBytes);
        totalBytes += value.byteLength;
      }
    } catch {
      await reader.cancel().catch(() => {});
      return null;
    } finally {
      reader.releaseLock();
    }
    if (!totalBytes) return null;
    const bytes = buffer.subarray(0, totalBytes);
    return { bytes, contentType, extension };
  }
  return null;
}

/** Import a commercially usable Openverse image, falling back from a broken preview to its original file. */
export async function importOpenverseProductImage({ imageId }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(imageId || ""))) throw new Error("Image sélectionnée invalide.");
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) throw new Error("Les identifiants Neon Object Storage ne sont pas configurés.");
  let detailResponse;
  try {
    detailResponse = await fetch("https://api.openverse.org/v1/images/" + encodeURIComponent(imageId) + "/", {
      headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error("La vérification de cette image est momentanément indisponible. Réessayez ou importez votre propre photo.");
  }
  if (!detailResponse.ok) throw new Error("Impossible de vérifier la licence de cette image.");
  const detail = await detailResponse.json().catch(() => null);
  if (!detail) throw new Error("Les informations de cette image sont indisponibles.");
  const license = String(detail.license || "").toLowerCase();
  const permittedLicenses = new Set(["cc0", "pdm", "by", "by-sa", "cc-by", "cc-by-sa"]);
  if (!permittedLicenses.has(license)) throw new Error("Cette image n'a pas une licence suffisamment claire pour un usage commercial. Choisissez une autre photo.");
  if (detail.mature) throw new Error("Cette image ne peut pas être utilisée dans le catalogue.");

  const proxyBase = "https://api.openverse.org/v1/images/" + encodeURIComponent(imageId) + "/thumb/";
  const candidates = [...new Set([
    detail.thumbnail,
    detail.url,
    proxyBase + "?full_size=true&compressed=true",
    proxyBase + "?full_size=false&compressed=true",
  ].map(safeOpenverseImageUrl).filter(Boolean))];
  let importedImage = null;
  for (const candidate of candidates) {
    importedImage = await fetchOpenverseImage(candidate);
    if (importedImage) break;
  }
  if (!importedImage) {
    throw new Error("Impossible de récupérer cette image depuis sa source. Essayez une autre photo ou importez un fichier.");
  }

  const { bytes, contentType, extension } = importedImage;
  const key = "products/openverse-" + crypto.randomUUID() + "." + extension;
  const client = new S3Client({ region, endpoint, forcePathStyle: true, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  await client.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: bytes, ContentType: contentType, CacheControl: "public, max-age=31536000, immutable" }));
  const sourceUrl = /^https?:\/\//i.test(String(detail.foreign_landing_url || "")) ? detail.foreign_landing_url : "";
  const licenseUrl = /^https?:\/\//i.test(String(detail.license_url || "")) ? detail.license_url : "";
  const title = String(detail.title || "Image produit").trim().slice(0, 180);
  const creator = String(detail.creator || "Auteur non renseigné").trim().slice(0, 120);
  const licenseLabel = license.toUpperCase() + (detail.license_version ? " " + detail.license_version : "");
  const attribution = ["Photo « " + title + " »", "par " + creator, "licence " + licenseLabel,
    sourceUrl ? "source : " + sourceUrl : "", licenseUrl ? "conditions : " + licenseUrl : ""].filter(Boolean).join(" — ").slice(0, 600);
  return { key, publicUrl: endpoint.replace(/\/$/, "") + "/" + BUCKET + "/" + key, attribution, title, creator, creatorName: creator, license: licenseLabel, licenseUrl, sourceUrl };
}

/** Admin-only helper: signed upload for the animated storefront cover. */
/** Admin-only helper: signed upload for the storefront cover. */
export async function createCoverUpload({ contentType, size }) {
  const formats = new Map([["image/gif","gif"],["image/png","png"],["image/jpeg","jpg"],["image/webp","webp"]]);
  const extension = formats.get(contentType);
  if (!extension) throw new Error("La couverture doit être un PNG, JPG, WebP ou GIF.");
  if (!Number.isFinite(size) || size < 1 || size > 5 * 1024 * 1024) throw new Error("La couverture doit peser 5 Mo maximum.");
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) throw new Error("Les identifiants Neon Object Storage ne sont pas configurés.");
  const key = "site/covers/lama-market-cover-" + crypto.randomUUID() + "." + extension;
  const client = new S3Client({ region, endpoint, forcePathStyle: true, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  const command = new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType, CacheControl: "public, max-age=300" });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
  return { key, uploadUrl, publicUrl: endpoint.replace(/\/$/, "") + "/" + BUCKET + "/" + key, headers: { "Content-Type": contentType } };
}

/** Admin-only public flyer upload for the single storefront announcement. */
export async function createAnnouncementFlyerUpload({ contentType, size }) {
  const formats = new Map([["image/png","png"],["image/jpeg","jpg"],["image/webp","webp"],["image/gif","gif"]]);
  const extension = formats.get(contentType);
  if (!extension) throw new Error("Le flyer doit être un PNG, JPG, WebP ou GIF.");
  if (!Number.isInteger(size) || size < 1 || size > 5 * 1024 * 1024) {
    throw new Error("Le flyer doit peser 5 Mo maximum.");
  }
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Les identifiants Neon Object Storage ne sont pas configurés.");
  }
  const key = "site/announcements/lama-market-announcement-" + crypto.randomUUID() + "." + extension;
  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ContentType: contentType,
    ContentLength: size,
    CacheControl: "public, max-age=300",
  });
  // Signing Content-Length makes the upload match the size checked by this server.
  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: 300,
    signableHeaders: new Set(["content-length"]),
  });
  return {
    key,
    uploadUrl,
    publicUrl: endpoint.replace(/\/$/, "") + "/" + BUCKET + "/" + key,
    headers: { "Content-Type": contentType },
  };
}


/** Delete only a flyer created for a Lama Market storefront announcement. */
export async function deleteAnnouncementFlyer({ publicUrl }) {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Les identifiants Neon Object Storage ne sont pas configurés.");
  }

  const publicPrefix = endpoint.replace(/\\/$/, "") + "/" + BUCKET + "/";
  const url = String(publicUrl || "");
  if (!url.startsWith(publicPrefix)) {
    throw new Error("Ce fichier ne provient pas du stockage des annonces Lama Market.");
  }

  const key = url.slice(publicPrefix.length);
  const allowedKey = /^site\\/announcements\\/lama-market-announcement-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(gif|png|jpe?g|webp)$/i;
  if (!allowedKey.test(key)) {
    throw new Error("Le chemin du flyer à supprimer n’est pas autorisé.");
  }

  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });
  await client.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  return { deleted: true };
}
\n/** Private evidence files for assigned deliveries. */
export async function createDeliveryProofUpload({ contentType, size }) {
  const extension = new Map([["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"]]).get(contentType);
  if (!extension) throw new Error("La preuve doit être une image JPG, PNG ou WebP.");
  if (!Number.isFinite(size) || size < 1 || size > 5 * 1024 * 1024) throw new Error("La preuve doit peser 5 Mo maximum.");
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Le stockage privé Neon n'est pas configuré.");
  }
  const key = `delivery-proofs/${crypto.randomUUID()}.${extension}`;
  const client = new S3Client({
    region, endpoint, forcePathStyle: true,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY },
  });
  const command = new PutObjectCommand({ Bucket: "uploads", Key: key, ContentType: contentType, CacheControl: "private, max-age=0" });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
  return { key, uploadUrl, headers: { "Content-Type": contentType } };
}

export async function createDeliveryProofDownload({ key }) {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Le stockage privé Neon n'est pas configuré.");
  }
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region, endpoint, forcePathStyle: true,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY },
  });
  return getSignedUrl(client, new GetObjectCommand({ Bucket: "uploads", Key: key }), { expiresIn: 300 });
}


/** Private evidence for a refund that has been processed outside the storefront. */
export async function createRefundProofUpload({ contentType, size }) {
  const extension = new Map([["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"],["application/pdf","pdf"]]).get(contentType);
  if (!extension) throw new Error("Justificatif accepté : JPG, PNG, WebP ou PDF.");
  if (!Number.isFinite(size) || size < 1 || size > 8 * 1024 * 1024) throw new Error("Le justificatif doit peser 8 Mo maximum.");
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) throw new Error("Le stockage privé Neon n'est pas configuré.");
  const key = `refund-proofs/${crypto.randomUUID()}.${extension}`;
  const client = new S3Client({ region, endpoint, forcePathStyle: true, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  const command = new PutObjectCommand({ Bucket: "uploads", Key: key, ContentType: contentType, CacheControl: "private, max-age=0" });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
  return { key, uploadUrl, headers: { "Content-Type": contentType } };
}

export async function createRefundProofDownload({ key }) {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) throw new Error("Le stockage privé Neon n'est pas configuré.");
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({ region, endpoint, forcePathStyle: true, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  return getSignedUrl(client, new GetObjectCommand({ Bucket: "uploads", Key: key }), { expiresIn: 300 });
}


function isSafeRoutePdfKey(key) {
  return typeof key === "string" && (
    /^route-reports\/daily\/\d{4}-\d{2}-\d{2}-summary\.pdf$/.test(key) ||
    /^route-reports\/deliveries\/[0-9a-f-]{36}\.pdf$/i.test(key)
  );
}

/** Store private daily summary PDFs and individual delivery route PDFs. */
export async function storeRoutePdf({ key, bytes, fileName }) {
  if (!isSafeRoutePdfKey(key)) throw new Error("Clé d'archive GPS invalide.");
  if (!Buffer.isBuffer(bytes) || bytes.length < 100 || bytes.length > 35 * 1024 * 1024) {
    throw new Error("Le rapport PDF est vide ou dépasse la taille autorisée.");
  }
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Le stockage privé Neon n'est pas configuré.");
  }
  const client = new S3Client({
    region, endpoint, forcePathStyle: true,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY },
  });
  await client.send(new PutObjectCommand({
    Bucket: "uploads",
    Key: key,
    Body: bytes,
    ContentType: "application/pdf",
    ContentLength: bytes.length,
    CacheControl: "private, no-store",
    ContentDisposition: "attachment; filename=\"" + String(fileName || "rapport-gps.pdf").replace(/[^a-zA-Z0-9._-]/g, "_") + "\"",
  }));
  return { key };
}

/** Create a short-lived private PDF URL after the caller passed the admin role check. */
export async function createRoutePdfDownload({ key }) {
  if (!isSafeRoutePdfKey(key)) throw new Error("Clé d'archive GPS invalide.");
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "us-east-2";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Le stockage privé Neon n'est pas configuré.");
  }
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region, endpoint, forcePathStyle: true,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY },
  });
  const fileName = key.split("/").pop();
  return getSignedUrl(client, new GetObjectCommand({
    Bucket: "uploads",
    Key: key,
    ResponseContentType: "application/pdf",
    ResponseContentDisposition: "attachment; filename=\"" + fileName + "\"",
  }), { expiresIn: 300 });
}
