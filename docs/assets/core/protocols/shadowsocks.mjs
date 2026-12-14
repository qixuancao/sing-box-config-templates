import {requireValue} from '../errors.mjs';
import {base64, boolean, checkedURL, decode, host, port, parameters} from './common.mjs';

export function parseShadowsocks(text) {
  // SIP002 userinfo and the older whole-authority Base64 form.
  let url, credential;
  const body = text.slice(5).split('#')[0].split('?')[0];
  if (!body.includes('@')) {
    const authority = base64(body);
    const separator = authority.lastIndexOf('@');
    requireValue(separator > 0, 'credentials');
    // Legacy credentials are already plaintext, not percent-encoded URL data.
    credential = authority.slice(0, separator);
    const address = authority.slice(separator + 1);
    requireValue(!/[/?#]/u.test(address), 'link');
    const tail = text.slice(5 + body.length);
    url = checkedURL(`ss://${address}${tail}`);
  } else {
    const userinfo = body.slice(0, body.lastIndexOf('@'));
    if (userinfo.includes(':')) {
      url = checkedURL(text);
      credential = `${decode(url.username)}:${decode(url.password)}`;
    } else {
      // Sub-Store uses standard Base64: a literal '/' here is not a URL path.
      credential = base64(decode(userinfo));
      url = checkedURL(`ss://${text.slice(5 + userinfo.length + 1)}`);
    }
  }
  requireValue(url.port, 'port');
  // udp/tfo/uot are capability hints. Plugins still need native JSON and must not be dropped.
  const params = parameters(url, ['udp', 'tfo', 'uot']);
  const colon = credential.indexOf(':');
  requireValue(colon > 0 && colon < credential.length - 1, 'credentials');
  const method = credential.slice(0, colon);
  requireValue(['aes-128-gcm', 'aes-192-gcm', 'aes-256-gcm', 'chacha20-ietf-poly1305', 'xchacha20-ietf-poly1305', '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305'].includes(method), 'method');
  const node = {type: 'shadowsocks', tag: decode(url.hash.slice(1)), server: host(url), server_port: port(url), method, password: credential.slice(colon + 1)};
  if (params.udp !== undefined && !boolean(params.udp)) node.network = 'tcp';
  if (params.tfo !== undefined && boolean(params.tfo)) node.tcp_fast_open = true;
  if (params.uot !== undefined && boolean(params.uot)) node.udp_over_tcp = true;
  return node;
}
