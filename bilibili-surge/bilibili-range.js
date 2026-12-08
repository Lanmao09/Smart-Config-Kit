// The module runs this file as a Surge http-request script using JavaScriptCore.
const MIN_CHUNK = 128 * 1024;
const MAX_RANGE = 1024 * 1024;
const MAX_PARTS = 4;
const DEADLINE_MS = 1200;
const SUBREQUEST_HEADER = "x-btr-surge-subrequest";
const CDN = new Map([
  ["cn", "upos-sz-mirrorcoso1.bilivideo.com"],
  ["overseas", "upos-hz-mirrorakam.akamaized.net"],
]);

function normalizeHeaders(headers) {
  return new Map(Object.entries(headers || {}).map(([name, value]) => [
    name.toLowerCase(), String(value).trim(),
  ]));
}

function getMediaRequest(request, sourceHeaders) {
  const url = /^(https?):\/\/(upos-[a-z0-9-]+\.bilivideo\.(?:com|cn|net)|upos-hz-mirrorakam\.akamaized\.net)(?::(80|443))?(\/upgcxcode\/[^?#]+\.m4s)(\?[^#]*)?$/i.exec(request.url);
  if (!url || request.method !== "GET") return null;

  const [, scheme, hostname, port, path, query = ""] = url;
  if (port && port !== (scheme.toLowerCase() === "https" ? "443" : "80")) return null;
  if (/(?:^\?|&)(?:range|start|end)=/i.test(query)) return null;
  if ([...sourceHeaders.keys()].some((name) => name.startsWith("if-") ||
      [SUBREQUEST_HEADER, "authorization", "cookie", "content-length", "transfer-encoding"].includes(name))) {
    return null;
  }

  const range = /^bytes=(\d+)-(\d+)$/i.exec(sourceHeaders.get("range") || "");
  if (!range) return null;
  const start = Number(range[1]);
  const end = Number(range[2]);
  const length = end - start + 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      length < 2 * MIN_CHUNK || length > MAX_RANGE) return null;
  return { scheme, hostname, path, query, start, end, length };
}

function fetchPart(url, headers, start, end) {
  return new Promise((resolve, reject) => {
    $httpClient.get({
      url,
      headers: { ...headers, Range: "bytes=" + start + "-" + end },
      timeout: 2,
      "binary-mode": true,
      "auto-redirect": false,
      "auto-cookie": false,
    }, (error, response, bytes) => {
      if (error) return reject(new Error("network"));
      if (!response || response.status !== 206) {
        return reject(new Error(response ? "http-" + response.status : "no-response"));
      }

      const fields = normalizeHeaders(response.headers);
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(fields.get("content-range") || "");
      const length = end - start + 1;
      const total = range ? Number(range[3]) : 0;
      if (!range || Number(range[1]) !== start || Number(range[2]) !== end ||
          !Number.isSafeInteger(total) || total <= end ||
          !(bytes instanceof Uint8Array) || bytes.byteLength !== length ||
          (fields.has("content-length") && fields.get("content-length") !== String(length)) ||
          (fields.has("content-encoding") && fields.get("content-encoding").toLowerCase() !== "identity") ||
          fields.has("set-cookie")) {
        return reject(new Error("invalid-range"));
      }

      const contentType = fields.get("content-type") || "application/octet-stream";
      if (!/^(?:(?:video|audio)\/[^;\s]+|application\/(?:octet-stream|mp4))(?:\s*;|$)/i.test(contentType)) {
        return reject(new Error("unexpected-content-type"));
      }
      resolve({
        bytes,
        total,
        contentType,
        etag: fields.get("etag"),
        modified: fields.get("last-modified"),
      });
    });
  });
}

(async function main() {
  const sourceHeaders = normalizeHeaders($request.headers);
  const media = getMediaRequest($request, sourceHeaders);
  if (!media) return $done({});

  const started = Date.now();
  const setting = typeof $argument === "string" ? /^cdn=(cn|overseas)$/.exec($argument) : null;
  const preferred = setting && CDN.get(setting[1]);
  const host = preferred || media.hostname;
  const useMirror = host.toLowerCase() !== media.hostname.toLowerCase();
  const url = useMirror
    ? media.scheme + "://" + host + media.path + media.query
    : $request.url;

  const headers = { "Accept-Encoding": "identity", [SUBREQUEST_HEADER]: "1" };
  const forwarded = useMirror ? ["user-agent", "accept"] : ["user-agent", "accept", "referer", "origin"];
  for (const name of forwarded) {
    if (sourceHeaders.has(name)) headers[name] = sourceHeaders.get(name);
  }

  const count = Math.min(MAX_PARTS, Math.floor(media.length / MIN_CHUNK));
  try {
    const requests = Array.from({ length: count }, (_, index) => {
      const start = media.start + Math.floor(index * media.length / count);
      const end = media.start + Math.floor((index + 1) * media.length / count) - 1;
      return fetchPart(url, headers, start, end);
    });
    const parts = await Promise.race([
      Promise.all(requests),
      new Promise((_, reject) => setTimeout(() => reject(new Error("deadline")), DEADLINE_MS)),
    ]);
    const first = parts[0];
    if (first.total <= media.end || parts.some((part) =>
      part.total !== first.total || part.contentType !== first.contentType ||
      part.etag !== first.etag || part.modified !== first.modified)) {
      throw new Error("inconsistent-parts");
    }

    const body = new Uint8Array(media.length);
    let offset = 0;
    for (const part of parts) {
      body.set(part.bytes, offset);
      offset += part.bytes.byteLength;
    }

    const responseHeaders = {
      "Accept-Ranges": "bytes",
      "Content-Range": "bytes " + media.start + "-" + media.end + "/" + first.total,
      "Content-Length": String(body.byteLength),
      "Content-Type": first.contentType,
      "Cache-Control": "no-store",
    };
    if (first.etag) responseHeaders.ETag = first.etag;
    if (first.modified) responseHeaders["Last-Modified"] = first.modified;
    console.log("BTR accelerated " + host + " " + count + " parts " + body.byteLength +
      " bytes " + (Date.now() - started) + " ms");
    $done({ response: { status: 206, headers: responseHeaders, body } });
  } catch (error) {
    console.log("BTR fallback " + host + " " + error.message + " " + (Date.now() - started) + " ms");
    $done({});
  }
}());
