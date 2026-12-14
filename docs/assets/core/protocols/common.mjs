import {requireValue, fail} from '../errors.mjs';
import {hasOwn, plain} from '../values.mjs';

export function decode(value) {
  try { return decodeURIComponent(value); } catch { fail('encoding'); }
}
export function base64(value) {
  requireValue(/^[A-Za-z0-9+/_-]*={0,2}$/.test(value) && value.length % 4 !== 1, 'encoding');
  try {
    const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from(raw, c => c.charCodeAt(0)));
  } catch { fail('encoding'); }
}
function tryURL(text) {
  try { return new URL(text); } catch { return null; }
}
export function checkedURL(text) {
  // Sub-Store may leave spaces in the name, but never allow them in the address or query.
  requireValue(!/\s/u.test(text.split('#', 1)[0]) && !/[\\\u0000-\u001f\u007f]/u.test(text) && !/%(?![0-9a-f]{2})/i.test(text), 'link');
  // Check the raw authority and path before URL can normalize extra slashes or dot segments.
  const authority = /^[a-z][a-z\d+.-]*:\/\/([^/?#]+)\/?(?:[?#]|$)/i.exec(text)?.[1];
  requireValue(authority && !authority.endsWith(':'), 'link');
  let url = tryURL(text);
  if (!url?.hostname) {
    // Older Chromium treats custom schemes as opaque paths. Parse locally with
    // a standard scheme whose default port won't hide the explicit node port.
    const scheme = /:0*80$/.test(authority) ? 'https' : 'http';
    url = tryURL(scheme + text.slice(text.indexOf(':')));
  }
  requireValue(url?.hostname && (!url.pathname || url.pathname === '/'), 'link');
  return url;
}
export function parameters(url, allowed) {
  const result = Object.create(null);
  for (const [key, value] of url.searchParams) {
    requireValue(allowed.includes(key) && !hasOwn(result, key), 'parameters');
    result[key] = value;
  }
  return result;
}
export function host(url) { return url.hostname.replace(/^\[|\]$/g, ''); }
export function port(url) {
  const value = url.port ? Number(url.port) : 443;
  requireValue(Number.isInteger(value) && value >= 1 && value <= 65535, 'port');
  return value;
}
export function boolean(value) {
  requireValue(['0', '1', 'true', 'false'].includes(value), 'parameters');
  return value === '1' || value === 'true';
}

export function tls(url, params, security = 'tls') {
  if (security === 'none') return undefined;
  requireValue(['tls', 'reality'].includes(security), 'security');
  requireValue(!(params.sni && params.peer && params.sni !== params.peer), 'parameters');
  // Some exporters supply several aliases for the same switch. They must agree.
  const insecure = [params.insecure, params.allowInsecure, params.allow_insecure].filter(value => value !== undefined).map(boolean);
  requireValue(insecure.every(value => value === insecure[0]), 'parameters');
  const result = {enabled: true, server_name: params.sni || params.peer || host(url), insecure: insecure[0] ?? false};
  if (params.alpn) {
    result.alpn = params.alpn.split(',');
    requireValue(result.alpn.every(plain), 'parameters');
  }
  if (params.fp) result.utls = {enabled: true, fingerprint: params.fp};
  if (security === 'reality') {
    requireValue(params.pbk && /^[A-Za-z0-9_-]{43}=?$/.test(params.pbk), 'reality');
    requireValue(params.sid === undefined || /^(?:[0-9a-f]{2}){0,8}$/i.test(params.sid), 'reality');
    requireValue(!result.insecure, 'reality');
    result.utls = {enabled: true, fingerprint: params.fp || 'chrome'};
    result.reality = {enabled: true, public_key: params.pbk, short_id: params.sid || ''};
  } else requireValue(params.pbk === undefined && params.sid === undefined, 'reality');
  return result;
}
export function transport(params) {
  const type = params.type || 'tcp';
  requireValue(params.headerType === undefined || params.headerType === 'none', 'transport');
  if (type === 'tcp') {
    requireValue(params.path === undefined && params.host === undefined && params.serviceName === undefined && params.mode === undefined && params.ed === undefined, 'transport');
    return undefined;
  }
  requireValue(['ws', 'grpc', 'httpupgrade'].includes(type), 'transport');
  if (type === 'grpc') {
    requireValue(params.path === undefined && params.host === undefined && params.ed === undefined && (params.mode === undefined || params.mode === 'gun'), 'transport');
    if (params.serviceName !== undefined && params.serviceName !== '') requireValue(plain(params.serviceName), 'transport');
    return {type: 'grpc', service_name: params.serviceName || ''};
  }
  requireValue(params.serviceName === undefined && params.mode === undefined, 'transport');
  if (type === 'httpupgrade') requireValue(params.ed === undefined, 'transport');
  let rawPath = params.path || '/';
  let ed = params.ed;
  if (type === 'ws') {
    const match = rawPath.match(/^(.*?)\?ed=([^&?#]+)$/);
    if (match) {
      requireValue(ed === undefined || ed === match[2], 'transport');
      rawPath = match[1] || '/';
      ed = match[2];
    }
  }
  requireValue(plain(rawPath), 'transport');
  const result = {type, path: rawPath};
  if (params.host) {
    requireValue(plain(params.host), 'transport');
    if (type === 'ws') result.headers = {Host: params.host};
    else result.host = params.host;
  }
  if (ed !== undefined) {
    const maxEarlyData = Number(ed);
    requireValue(/^[1-9]\d*$/.test(String(ed)) && Number.isInteger(maxEarlyData) && maxEarlyData <= 65535, 'transport');
    result.max_early_data = maxEarlyData;
    result.early_data_header_name = 'Sec-WebSocket-Protocol';
  }
  return result;
}
