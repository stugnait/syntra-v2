const backendUrl = process.env.BACKEND_URL || 'http://127.0.0.1:8000';

const hopByHopHeaders = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function buildBackendUrl(request, params) {
  const sourceUrl = new URL(request.url);
  const path = (params?.path || []).join('/');
  const trailingSlash = sourceUrl.pathname.endsWith('/') ? '/' : '';
  const target = new URL(`/api/${path}${trailingSlash}`, backendUrl);
  target.search = sourceUrl.search;
  return target;
}

function buildHeaders(request) {
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('connection');
  headers.delete('content-length');
  return headers;
}

async function proxy(request, context) {
  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const params = await context.params;
  const response = await fetch(buildBackendUrl(request, params), {
    method,
    headers: buildHeaders(request),
    body: hasBody ? await request.arrayBuffer() : undefined,
    redirect: 'manual',
  });

  const headers = new Headers();
  response.headers.forEach((value, key) => {
    if (!hopByHopHeaders.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  });

  return new Response(await response.arrayBuffer(), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
