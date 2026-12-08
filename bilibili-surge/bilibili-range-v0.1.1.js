// The module runs this file as a Surge http-request script using JavaScriptCore.
const MIN_CHUNK = 128 * 1024;
const MIN_IP_CHUNK = 64 * 1024;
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

function isPublicIPv4(hostname) {
  const octets = hostname.split(".").map(Number);
  if (octets.length !== 4 || octets.join(".") !== hostname || octets.some((octet) => octet > 255)) {
    return false;
  }
  const [a, b, c] = octets;
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

function getMediaRequest(request, sourceHeaders, allowIP) {
  const domain = /^(https?):\/\/(upos-[a-z0-9-]+\.bilivideo\.(?:com|cn|net)|upos-hz-mirrorakam\.akamaized\.net)(?::(80|443))?(\/upgcxcode\/[^?#]+\.m4s)(\?[^#]*)?$/i.exec(request.url);
  const ip = !domain && allowIP && /^(http):\/\/((?:\d{1,3}\.){3}\d{1,3})(?::(80|8000))?(\/(?:v1\/resource\/)?upgcxcode\/\d+\/\d+\/\d+\/\d+(?:-\d+)+\.m4s)(\?[^#]+)$/.exec(request.url);
  const url = domain || ip;
  if (!url || request.method !== "GET") return null;

  const [, scheme, hostname, port, path, query = ""] = url;
  if (ip) {
    const host = sourceHeaders.get("host");
    const authority = hostname + (port ? ":" + port : "");
    if (!isPublicIPv4(hostname) || (host && host !== hostname && host !== authority) ||
        sourceHeaders.get("user-agent") !== "Bilibili Freedoooooom/MarkII" ||
        !/(?:^\?|&)platform=iphone(?:&|$)/.test(query) ||
        !/(?:^\?|&)upsig=[a-f\d]{32}(?:&|$)/i.test(query) ||
        !/(?:^\?|&)deadline=\d{10}(?:&|$)/.test(query)) {
      return null;
    }
  } else if (port && port !== (scheme.toLowerCase() === "https" ? "443" : "80")) {
    return null;
  }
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
  const minChunk = ip ? MIN_IP_CHUNK : MIN_CHUNK;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      length < 2 * minChunk || length > MAX_RANGE) return null;
  return { scheme, hostname, path, query, start, end, length, minChunk, directIP: Boolean(ip) };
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
  const setting = typeof $argument === "string" ? /^cdn=(origin|cn|overseas)(&ip=1)?$/.exec($argument) : null;
  const media = getMediaRequest($request, sourceHeaders, Boolean(setting && setting[2]));
  if (!media) return $done({});

  const started = Date.now();
  const preferred = setting && !media.directIP && CDN.get(setting[1]);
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
  if (media.directIP && sourceHeaders.has("host")) headers.Host = sourceHeaders.get("host");

  const count = Math.min(MAX_PARTS, Math.floor(media.length / media.minChunk));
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
