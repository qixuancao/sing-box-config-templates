import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync as read, statSync, rmSync, symlinkSync, linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parseNodes, validateNodes, renderConfig, customizeTemplate, profilePath, errorMessage, ConfigError, PLATFORMS, CORES} from '../docs/assets/config-core.mjs';
import {PROFILES} from '../docs/assets/profiles.mjs';
import {clone, MAX_JSON_DEPTH} from '../docs/assets/core/values.mjs';
import {uuid, links, tcp, udp, legacyPassword, legacySS, subStoreLinks} from './fixtures.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const deepNodes = depth => '{"outbounds":[{"type":"http","tag":"test","server":"example.com","server_port":443,"extra":' + '['.repeat(depth) + '0' + ']'.repeat(depth) + '}]}';

test('older browsers with opaque custom URLs or missing Object.hasOwn preserve node fields', () => {
  const NativeURL = globalThis.URL, hasOwn = Object.hasOwn;
  const input = [links.hy2, links.naive, 'hy2://password@[2001:db8::1]#Demo Node',
    'socks://example.com:80', 'socks://example.com:443', subStoreLinks].join('\n');
  const expected = parseNodes(input);
  try {
    Object.hasOwn = undefined;
    globalThis.URL = class extends NativeURL {
      constructor(text) {
        if (text.startsWith('hy2:')) return {hostname: '', pathname: text.slice(4)};
        if (!/^https?:/.test(text)) throw new TypeError();
        super(text);
      }
    };
    assert.equal(profilePath('android', '1.15'), 'platforms/android/1.15/fakeip.json');
    assert.deepEqual(parseNodes(input), expected);
    assert.throws(() => parseNodes('socks://example.com'), {code: 'port'});
    assert.throws(() => parseNodes('hy2://pass@example.com?sni=a&sni=b'), {code: 'parameters'});
  } finally {
    globalThis.URL = NativeURL;
    Object.hasOwn = hasOwn;
  }
});

test('Sub-Store URI options preserve credentials, TLS and UDP capabilities', () => {
  const {outbounds, udp_outbounds} = parseNodes(subStoreLinks);
  const [ss, uot, hy2, tuic, anytls, vless, vmess, socks] = outbounds;
  assert.equal(ss.password, 'ab?'); // Standard Base64 userinfo ends in a slash.
  assert.equal(ss.server_port, 80);
  assert.equal(ss.tcp_fast_open, true);
  assert.equal(uot.udp_over_tcp, true);
  assert.equal(hy2.hop_interval, '30s');
  assert.deepEqual(hy2.server_ports, ['20000:30000']);
  assert.equal(tuic.tls.insecure, true);
  assert.equal(anytls.tls.insecure, true);
  assert.equal(anytls.tls.utls.fingerprint, 'chrome');
  assert.equal(vless.packet_encoding, '');
  assert.equal(vmess.packet_encoding, 'packetaddr');
  assert.equal(socks.tag, '香港 01');
  assert.equal(socks.username, undefined);
  assert.deepEqual(udp_outbounds, ['UOT', 'Hy2', 'Any', 'VLESS', 'VMess', '香港 01']);
});

test('five link adapters preserve decoded credentials, TLS and transport', () => {
  const document = parseNodes(Object.values(links).join('\n'));
  assert.equal(document.outbounds.length, 5);
  assert.equal(document.outbounds[0].password, 'p@ss:word');
  assert.equal(document.outbounds[1].password, 'user:password');
  assert.deepEqual(document.outbounds[1].obfs, {type: 'salamander', password: 'example-password'});
  assert.deepEqual(document.outbounds[2].transport, {type: 'ws', path: '/proxy', headers: {Host: 'example.com'}});
  assert.equal(document.outbounds[3].method, 'aes-128-gcm');
  assert.deepEqual(document.outbounds[4].transport, {type: 'grpc', service_name: 'example'});
  assert.equal(new Set(document.outbounds.map(n => n.tag)).size, 5);
  assert.equal(document.udp_outbounds.length, 4);
  assert.equal(document.udp_outbounds.includes(document.outbounds[0].tag), false);
});

test('Base64 subscription text, VMess, TUIC, AnyTLS, SOCKS5, Hysteria2 mport and WS early data', () => {
  const vmessJson = Buffer.from(JSON.stringify({
    v: '2', ps: 'VMess-WS', add: 'example.com', port: '443', id: uuid, aid: '0',
    scy: 'auto', net: 'ws', type: 'none', host: 'example.com', path: '/ws?ed=2048', tls: 'tls', sni: 'example.com', alpn: 'h2,http/1.1', fp: 'chrome',
  })).toString('base64');
  const lines = [
    `vmess://${vmessJson}`,
    `vmess://${uuid}@example.com:443?security=tls&encryption=aes-128-gcm&type=ws&host=example.com&path=%2Fedge&ed=2048#VMess-URL`,
    `tuic://${uuid}:tuic-pass@example.com:443?sni=example.com&alpn=h3&congestion_control=bbr&udp_relay_mode=native&zero_rtt_handshake=1#TUIC-Node`,
    'anytls://any-pass@example.com:443?sni=example.com&fp=chrome#AnyTLS-Node',
    'hy2://hy2-pass@example.com:443?sni=example.com&mport=20000-30000,35000&upmbps=100&downmbps=500#Hy2-Hop',
    'socks5://' + Buffer.from('socks-user:socks-pass').toString('base64') + '@example.com:1080#SOCKS-Node',
  ];
  const subscription = Buffer.from(lines.join('\n')).toString('base64').replace(/(.{40})/g, '$1\n');
  const parsed = parseNodes(subscription);
  assert.equal(parsed.outbounds.length, 6);
  assert.equal(parsed.udp_outbounds.length, 6);
  assert.deepEqual(parsed.outbounds[0].transport, {
    type: 'ws', path: '/ws', headers: {Host: 'example.com'},
    max_early_data: 2048, early_data_header_name: 'Sec-WebSocket-Protocol',
  });
  assert.equal(parsed.outbounds[1].security, 'aes-128-gcm');
  assert.equal(parsed.outbounds[1].transport.max_early_data, 2048);
  assert.equal(parsed.outbounds[2].type, 'tuic');
  assert.equal(parsed.outbounds[2].congestion_control, 'bbr');
  assert.equal(parsed.outbounds[2].zero_rtt_handshake, true);
  assert.equal(parsed.outbounds[3].type, 'anytls');
  assert.deepEqual(parsed.outbounds[3].tls.utls, {enabled: true, fingerprint: 'chrome'});
  assert.deepEqual(parsed.outbounds[4].server_ports, ['20000:30000', '35000:35000']);
  assert.equal(parsed.outbounds[4].up_mbps, 100);
  assert.equal(parsed.outbounds[4].down_mbps, 500);
  assert.equal(parsed.outbounds[5].type, 'socks');
  assert.equal(parsed.outbounds[5].username, 'socks-user');
  assert.equal(parsed.outbounds[5].password, 'socks-pass');
});

test('legacy SS, IPv6, Unicode names and colliding link names', () => {
  const legacy = 'ss://' + btoa('aes-128-gcm:example-password@203.0.113.7:8388') + '#Legacy';
  assert.equal(parseNodes(legacy).outbounds[0].server, '203.0.113.7');
  const document = parseNodes('hy2://password@[2001:db8::1]:443#%E8%8A%82%E7%82%B9\n' + links.naive.replace('#Test', '#select'));
  assert.equal(document.outbounds[0].server, '2001:db8::1');
  assert.equal(document.outbounds[0].tag, '节点');
  assert.equal(document.outbounds[1].tag, 'select-2');
});

test('legacy and SIP002 SS preserve literal special characters without a URL round trip', () => {
  for (const password of ['p#ss', 'p?ss', 'p%41ss', 'p%ss', 'pass word', legacyPassword]) {
    for (const server of ['example.com', '[2001:db8::1]']) {
      const credential = `aes-128-gcm:${password}`;
      const tag = '#%E8%8A%82%E7%82%B9%20+%25';
      const variants = [
        'ss://' + Buffer.from(`${credential}@${server}:8388`).toString('base64') + tag,
        'ss://' + Buffer.from(`${credential}@${server}:8388`).toString('base64url') + tag,
        'ss://' + Buffer.from(credential).toString('base64url') + `@${server}:8388` + tag,
        `ss://aes-128-gcm:${encodeURIComponent(password)}@${server}:8388` + tag,
      ];
      for (const link of variants) {
        const node = parseNodes(link).outbounds[0];
        assert.equal(node.password, password);
        assert.equal(node.server, server.replace(/^\[|\]$/g, ''));
        assert.equal(node.server_port, 8388);
        assert.equal(node.tag, '节点 +%');
      }
    }
  }
  for (const authority of [
    'aes-128-gcm:example-password', 'aes-128-gcm:@example.com:8388',
    'aes-128-gcm:example-password@example.com',
    'aes-128-gcm:example-password@example.com:8388/path',
    'aes-128-gcm:example-password@example.com:8388?hidden=1',
    'aes-128-gcm:example-password@example.com:8388#hidden',
  ]) assert.throws(() => parseNodes('ss://' + Buffer.from(authority).toString('base64')), ConfigError);
  assert.throws(() => parseNodes(legacySS.replace('#Legacy', '?plugin=unknown')), {code: 'parameters'});
  assert.throws(() => parseNodes(legacySS.replace('#Legacy', '#%ZZ')), ConfigError);
});

test('transport Host rejects control characters in links and native JSON without exposing input', () => {
  const secret = 'PRIVATE-PASSWORD-FIXTURE';
  const node = parseNodes(links.trojan).outbounds[0];
  const rejected = operation => assert.throws(operation, error => {
    assert.ok(error instanceof ConfigError);
    assert.equal(error.code, 'transport');
    assert.equal(error.position, 1);
    for (const language of ['zh', 'en']) assert.equal(errorMessage(error, language).includes(secret), false);
    return true;
  });
  for (const code of [...Array(32).keys(), 127]) {
    const host = `example.com${String.fromCharCode(code)}${secret}`;
    for (const type of ['ws', 'httpupgrade']) {
      rejected(() => parseNodes(`trojan://${secret}@example.com:443?type=${type}&host=${encodeURIComponent(host)}`));
    }
    for (const key of ['Host', 'host', 'hOsT']) {
      for (const value of [host, [host], ['example.com', host]]) {
        const document = {outbounds: [{...node, transport: {type: 'ws', headers: {[key]: value}}}]};
        rejected(() => validateNodes(document));
        rejected(() => parseNodes(JSON.stringify(document)));
      }
    }
    rejected(() => validateNodes({outbounds: [{...node, transport: {type: 'httpupgrade', host}}]}));
  }
  for (const host of ['', 'example.com', 'example.com:443', '[2001:db8::1]:443']) {
    for (const transport of [
      {type: 'ws', path: '/proxy', headers: {Host: host, 'X-Test': 'retained'}},
      {type: 'ws', headers: {host: [host]}},
      {type: 'httpupgrade', host},
    ]) assert.deepEqual(validateNodes({outbounds: [{...node, transport}]}).outbounds[0].transport, transport);
  }
});

test('deep or non-JSON structures fail with safe ConfigError codes rather than stack errors', () => {
  const nested = depth => JSON.parse('['.repeat(depth) + '0' + ']'.repeat(depth));
  assert.deepEqual(clone(nested(MAX_JSON_DEPTH)), nested(MAX_JSON_DEPTH));
  assert.throws(() => clone(nested(MAX_JSON_DEPTH + 1)), {code: 'too-deep'});
  const deep = deepNodes(60000);
  assert.ok(Buffer.byteLength(deep) < 1024 * 1024);
  const nodes = JSON.parse(deep);
  const template = {...PROFILES[profilePath('android')], extra: nodes.outbounds[0].extra};
  for (const operation of [
    () => parseNodes(deep), () => validateNodes(nodes),
    () => renderConfig(template, {outbounds: [tcp]}),
    () => renderConfig(PROFILES[profilePath('android')], nodes),
  ]) assert.throws(operation, error => {
    assert.ok(error instanceof ConfigError);
    assert.equal(error.code, 'too-deep');
    assert.match(errorMessage(error, 'en'), /100 levels/);
    assert.match(errorMessage(error, 'zh'), /100 层/);
    return true;
  });
  const cyclic = {...tcp}; cyclic.extra = cyclic;
  assert.throws(() => validateNodes({outbounds: [cyclic]}), {code: 'json'});
  const shared = {extension: {value: 1}};
  const document = {outbounds: [{...tcp, extra: shared, another: {extra: shared}}]};
  assert.deepEqual(validateNodes(document).outbounds, document.outbounds);
  const prototypeKey = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.equal(Object.hasOwn(clone(prototypeKey), '__proto__'), true);
  assert.equal(Object.prototype.polluted, undefined);
});

test('invalid or unsupported link options fail without exposing input', () => {
  const secret = 'PRIVATE-PASSWORD-FIXTURE';
  const invalid = [
    `https://example.com/sub?token=${secret}`,
    `naive+https://user:${secret}@example.com:443?quic=1`,
    `naive+https://user:${secret}@example.com:443?sni=a&sni=b`,
    `naive+https://user:${secret}@example.com:0`,
    `naive+https://user:${secret}@example.com:70000`,
    `naive+https://user:${secret}@example.com/path`,
    `naive+https://user:${secret}@example.com#%ZZ`,
    `hy2:///${secret}@example.com:443`,
    `hy2://${secret}@example.com:443/path/..`,
    `hy2://${secret}@example.com:443?sni=bad name`,
    `hy2://${secret}@example.com:443?hop-interval=0`,
    `hy2://${secret}@example.com:443?fastopen=invalid`,
    `anytls://${secret}@example.com:443?insecure=0&allowInsecure=1`,
    `anytls://${secret}@example.com:443?security=none`,
    `anytls://${secret}@example.com:443?type=ws`,
    `vless://${uuid}@example.com:443?security=none&allow_insecure=1`,
    `vless://${uuid}@example.com:443?packetEncoding=unknown`,
    `ss://${btoa('aes-128-gcm:' + secret)}@example.com:8388?udp=bad`,
    `trojan://${secret}@example.com:443?type=xhttp`,
    `trojan://${secret}@example.com:443?type=tcp&headerType=http`,
    `trojan://${secret}@example.com:443?security=none`,
    `hy2://${secret}@example.com:443?pinSHA256=abc`,
    `ss://${btoa('aes-128-gcm:' + secret)}@example.com:8388?plugin=unknown`,
    `vless://${uuid}@example.com:443?security=none&sni=example.com`,
    `vless://${uuid}@example.com:443?security=reality&pbk=invalid`,
    `hy2://${secret}@example.com:443?mport=40000-20000`,
    `hy2://${secret}@example.com:443?mport=20000&ports=30000`,
    `hy2://${secret}@example.com:443?upmbps=0`,
    `tuic://not-a-uuid:${secret}@example.com:443`,
    `tuic://${uuid}:${secret}@example.com:443?congestion_control=invalid`,
    `anytls://${secret}@example.com:443?unknown=1`,
    `socks5://:${secret}@example.com:1080`,
    `socks5://user:${secret}@example.com`,
    'vmess://' + Buffer.from(JSON.stringify({v: '2', add: 'example.com', port: 443, id: secret})).toString('base64'),
    'vmess://' + Buffer.from(JSON.stringify({v: '2', add: 'example.com', port: 443, id: uuid, scy: 'aes-128-gcm', security: 'none', ps: secret})).toString('base64'),
    'vmess://' + Buffer.from(JSON.stringify({v: '2', add: 'example.com', port: 443, id: uuid})).toString('base64') + `#a#${secret}`,
    Buffer.from(`hy2://${secret}@example.com:443?unknown=1`).toString('base64'),
  ];
  for (const input of invalid) {
    assert.throws(() => parseNodes(input), error => {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.position, 1);
      assert.equal(errorMessage(error).includes(secret), false);
      assert.equal(errorMessage(error, 'en').includes(secret), false);
      return true;
    });
  }
  assert.throws(() => parseNodes('{"password":"' + secret + '",}'), {code: 'json'});
});

test('native JSON shapes, automatic UDP inference and explicit override', () => {
  for (const document of [udp, [udp], {outbounds: [udp]}]) {
    assert.deepEqual(parseNodes(JSON.stringify(document)).udp_outbounds, ['udp']);
  }
  assert.deepEqual(validateNodes({outbounds: [tcp, udp]}).udp_outbounds, ['udp']);
  assert.deepEqual(validateNodes({outbounds: [tcp, udp], udp_outbounds: []}).udp_outbounds, []);
  assert.throws(() => validateNodes({outbounds: [tcp], udp_outbounds: ['tcp']}), {code: 'udp-tcp'});
  for (const document of [
    {outbounds: []}, {outbounds: [tcp, tcp]}, {outbounds: [{...tcp, tag: 'select'}]},
    {outbounds: [tcp], udp_outbounds: ['missing']}, {outbounds: [tcp], udp_outbounds: 'tcp'},
    {outbounds: [udp], udp_outbounds: ['udp', 'udp']},
    {outbounds: [udp], udp_outbounds: null},
    {outbounds: [{...tcp, tag: '   '}]},
    {outbounds: [{...udp, tls: {enabled: false}}]},
    {outbounds: [{...tcp, server_port: 0}]},
  ]) assert.throws(() => validateNodes(document), ConfigError);
});

test('application policies are identical for TCP and UDP, with capability-aware automatic selection', () => {
  assert.equal(Object.keys(PROFILES).length, Object.values(PLATFORMS).flat().length * CORES.length);
  const nodes = {outbounds: [tcp], udp_outbounds: []};
  const snapshot = JSON.stringify(nodes);
  for (const [path, template] of Object.entries(PROFILES)) {
    const before = JSON.stringify(template);
    const config = renderConfig(template, nodes);
    assert.equal(JSON.stringify(template), before);
    assert.equal(JSON.stringify(nodes), snapshot);
    assert.equal(JSON.stringify(config).includes('udp-auto'), false, path);
    assert.deepEqual(config.route.rules.filter(r => r.outbound === 'direct'), template.route.rules.filter(r => r.outbound === 'direct'));
    assert.deepEqual(config.route.rules, template.route.rules);
    assert.equal(config.route.rules.some(r => r.network === 'udp'), false, path);
    assert.deepEqual(config.outbounds.find(n => n.tag === 'auto').outbounds, ['tcp']);
    const mixed = renderConfig(template, {outbounds: [tcp, udp]});
    assert.deepEqual(mixed.outbounds.find(n => n.tag === 'auto').outbounds, ['udp']);
    assert.ok(mixed.outbounds.find(n => n.tag === 'select').outbounds.includes('tcp'));
    for (const service of ['streaming', 'ai', 'telegram', 'microsoft', 'apple', 'google', 'github']) {
      assert.deepEqual(mixed.outbounds.find(n => n.tag === service).outbounds, ['select', 'auto', 'direct', 'tcp', 'udp']);
    }
    assert.deepEqual(mixed.route.rules, template.route.rules);
  }
});

test('profile selection rejects path traversal and unsupported combinations', () => {
  for (const [platform, scenarios] of Object.entries(PLATFORMS)) {
    assert.ok(PROFILES[profilePath(platform)]);
    for (const core of CORES) {
      for (const scenario of scenarios) {
        const path = `platforms/${platform}/${core}/${scenario}.json`;
        assert.equal(profilePath(platform, core, scenario), path);
        assert.deepEqual(PROFILES[path], JSON.parse(read(join(ROOT, path), 'utf8')));
      }
    }
  }
  for (const args of [['../../private'], ['android', '1.12'], ['ios', '1.14', 'mixed'], ['__proto__']]) assert.throws(() => profilePath(...args), {code: 'profile'});
});

test('missing node references do not produce downloadable configurations', () => {
  assert.throws(() => renderConfig(PROFILES[profilePath('android')], {outbounds: [{...tcp, detour: 'missing'}]}), {code: 'reference'});
  assert.throws(() => renderConfig(PROFILES[profilePath('android')], {outbounds: [{...tcp, domain_resolver: 'dns_direct'}]}), {code: 'reference'});
  assert.throws(() => renderConfig(PROFILES[profilePath('android')], {outbounds: [{...tcp, detour: 'select'}]}), {code: 'reference-cycle'});
});

test('CLI output is private and atomic, preserves old files and refuses input aliases', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sing-box-cli-'));
  const source = join(directory, 'nodes.txt'), output = join(directory, 'sing-box.json');
  const run = (args, input) => spawnSync(process.execPath, [join(ROOT, 'scripts/generate.mjs'), ...args], {encoding: 'utf8', input});
  try {
    writeFileSync(source, links.naive);
    assert.equal(run(['--input', source, '--output', output]).status, 0);
    assert.equal(statSync(output).mode & 0o777, 0o600);
    const original = read(output, 'utf8');
    for (const invalid of ['not-a-node', deepNodes(60000), 'trojan://DO-NOT-ECHO@example.com:443?type=ws&host=a%0D%0Ab']) {
      writeFileSync(source, invalid);
      const result = run(['--input', source, '--output', output]);
      assert.notEqual(result.status, 0);
      assert.equal(read(output, 'utf8'), original);
      assert.equal(result.stderr.includes('DO-NOT-ECHO'), false);
      if (invalid.startsWith('{')) assert.match(result.stderr, /100 levels/);
    }
    writeFileSync(source, links.naive);
    const dnsSource = join(ROOT, profilePath('android', '1.14', 'fakeip'));
    const dnsBefore = read(dnsSource, 'utf8');
    const dnsAlias = join(directory, 'dns-source-alias.json');
    symlinkSync(dnsSource, dnsAlias);
    const dnsOverwrite = run(['--platform', 'linux', '--access', 'tun', '--dns', 'fakeip', '--input', source, '--output', dnsAlias]);
    assert.notEqual(dnsOverwrite.status, 0);
    assert.match(dnsOverwrite.stderr, /must not overwrite an input file/);
    assert.equal(read(dnsSource, 'utf8'), dnsBefore);
    for (const alias of [source, join(directory, 'symlink'), join(directory, 'hardlink')]) {
      if (alias.endsWith('symlink')) symlinkSync(source, alias);
      if (alias.endsWith('hardlink')) linkSync(source, alias);
      const result = run(['--input', source, '--output', alias]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /must not overwrite an input file/);
      assert.equal(read(source, 'utf8'), links.naive);
    }
    assert.equal(run(['--input', '-', '--output', output, '--platform', 'linux'], links.hy2).status, 0);
    assert.equal(JSON.parse(read(output, 'utf8')).inbounds[0].type, 'mixed');
    for (const options of [
      ['--platform', 'android', '--access', 'system'],
      ['--access', 'invalid'], ['--dns', 'invalid'],
      ['--platform', 'linux', '--access', 'local', '--dns', 'fakeip'],
      ['--scenario', 'realip', '--access', 'tun'], ['--port', '12.5'],
      ['--direct-dns', '192.0.2.53'], ['--scenario', 'udp-first'],
      ['--platform', 'linux', '--access', 'tun', '--port', '7890'],
      ['--platform', 'linux', '--access', 'tun', '--port', '2080'],
      ['--platform', 'android', '--port', '2080'],
      ['--platform', 'android', '--clash-api-port', '9090'],
      ['--platform', 'linux', '--port', '9090', '--clash-api-port', '9090'],
      ['--platform', 'android', '--overlay'],
      ['--platform', 'linux', '--access', 'tun', '--no-lan-bypass', '--overlay'],
    ]) {
      const before = read(output, 'utf8');
      assert.notEqual(run(['--input', source, '--output', output, ...options]).status, 0, options.join(' '));
      assert.equal(read(output, 'utf8'), before);
    }
    // CLI mistakes name the actual option instead of blaming the page template.
    for (const [options, message] of [
      [['--platform', 'linux', '--access', 'tun', '--port', '7890'], /TUN does not use --port/],
      [['--platform', 'linux', '--access', 'local', '--dns', 'fakeip'], /FakeIP requires TUN/],
      [['--platform', 'linux', '--port', '12.5'], /Port must be an integer/],
      [['--direct-dns', '192.0.2.53'], /DNS provider must be/],
    ]) {
      const result = run(['--input', source, '--output', output, ...options]);
      assert.notEqual(result.status, 0, options.join(' '));
      assert.match(result.stderr, message, options.join(' '));
      assert.doesNotMatch(result.stderr, /update the page/, options.join(' '));
    }
    const templatePath = join(directory, 'private-template.json');
    const template = structuredClone(PROFILES[profilePath('linux', '1.14', 'mixed')]);
    template.log.level = 'debug';
    writeFileSync(templatePath, JSON.stringify(template), {mode: 0o600});
    assert.notEqual(run(['--template', templatePath, '--ipv6', '--input', source, '--output', output]).status, 0);
    const privateResult = run(['--template', templatePath, '--input', source, '--output', output]);
    assert.equal(privateResult.status, 0, privateResult.stderr);
    const rendered = JSON.parse(read(output, 'utf8'));
    assert.equal(rendered.log.level, 'debug');
    assert.equal(rendered.inbounds[0].type, 'mixed');
    assert.equal(rendered.outbounds.find(node => node.type === 'naive').password, 'p@ss:word');
    assert.deepEqual(JSON.parse(read(templatePath, 'utf8')), template);
  } finally { rmSync(directory, {recursive: true, force: true}); }
});


test('advanced ingress and DNS configuration is real, isolated and validated', () => {
  const sample = PROFILES[profilePath('linux', '1.14', 'mixed')];
  const original = JSON.stringify(sample);
  const edited = customizeTemplate(sample, {
    systemProxy: true, listenPort: 3128, directDns: '1.12.12.12', proxyDns: '8.8.8.8',
    adblock: true, ruleSetProxy: true, clashApiPort: 9090,
    dnsTemplate: PROFILES[profilePath('android', '1.14', 'realip')]
  });
  assert.equal(edited.inbounds[0].set_system_proxy, true);
  assert.equal(edited.inbounds[0].listen_port, 3128);
  assert.equal(edited.dns.servers.find(item => item.tag === 'direct-dns').server, '1.12.12.12');
  assert.equal(edited.dns.servers.find(item => item.tag === 'direct-dns-bootstrap').server, '1.12.12.12');
  assert.equal(edited.dns.servers.find(item => item.tag === 'proxy-dns').server, '8.8.8.8');
  assert.equal(edited.route.rule_set.some(item => item.tag === 'category-ads-all' && item.http_client === 'rule-set-direct'), true);
  assert.equal(edited.route.rules.some(item => item.rule_set === 'category-ads-all' && item.action === 'reject'), true);
  assert.equal(edited.dns.rules.some(item => item.rule_set === 'category-ads-all' && item.action === 'reject'), true);
  assert.equal(edited.http_clients.find(item => item.tag === 'rule-set-direct').detour, 'select');
  assert.equal(edited.experimental.clash_api.external_controller, '127.0.0.1:9090');
  const legacyEdited = customizeTemplate(PROFILES[profilePath('linux', '1.13', 'mixed')], {adblock: true, ruleSetProxy: true});
  assert.ok(legacyEdited.route.rule_set.every(item => item.download_detour === 'select'));
  assert.equal(JSON.stringify(sample), original, 'preset must not be mutated');
  assert.equal(renderConfig(edited, {outbounds: [udp]}).inbounds[0].set_system_proxy, true);
  const local = customizeTemplate(sample);
  assert.equal(local.inbounds[0].set_system_proxy, false);
  assert.equal(local.inbounds[0].listen_port, 2080);
  for (const invalid of [0, -1, 65536, 100.5, '2080']) {
    assert.throws(() => customizeTemplate(sample, {listenPort: invalid}), ConfigError);
  }
  for (const invalid of ['999.1.1.1', 'a.example', '127.0.0.1:53', '1.1.1.1\n0.0.0.0', '01.1.1.1', '192.0.2.53']) {
    assert.throws(() => customizeTemplate(sample, {directDns: invalid}), ConfigError);
  }
  assert.throws(() => customizeTemplate(sample, {systemProxy: true, listenPort: 3000,
    dnsTemplate: PROFILES[profilePath('android', '1.14', 'fakeip')]}), ConfigError);
  const tun = PROFILES[profilePath('linux', '1.14', 'tun')];
  const fake = customizeTemplate(tun, {dnsTemplate: PROFILES[profilePath('android', '1.14', 'fakeip')]});
  assert.equal(fake.experimental.cache_file.store_fakeip, true);
  assert.equal(fake.dns.servers.some(server => server.type === 'fakeip'), true);
  assert.equal(renderConfig(fake, {outbounds: [udp]}).inbounds[0].type, 'tun');
  assert.throws(() => customizeTemplate(tun, {systemProxy: true}), ConfigError);
});

test('IPv6 settings update DNS, routing and TUN together without bypassing virtual ranges', () => {
  for (const [path, base] of Object.entries(PROFILES)) {
    const before = JSON.stringify(base);
    const dual = customizeTemplate(base, {ipv6: true});
    assert.equal(JSON.stringify(base), before);
    assert.equal(dual.dns.strategy, 'prefer_ipv4', path);
    assert.equal(dual.dns.rules.some(r => r.action === 'predefined' && r.query_type.includes('AAAA')), false);
    assert.equal(dual.route.rules.some(r => r.ip_version === 6 && r.action === 'reject'), false);
    assert.ok(dual.route.rules.filter(r => r.action === 'resolve').every(r => r.strategy === 'prefer_ipv4'));
    assert.equal(dual.route.default_domain_resolver.strategy, 'prefer_ipv4');
    for (const server of dual.dns.servers.filter(s => s.type === 'fakeip')) {
      assert.equal(server.inet6_range, 'fc00::/18');
      assert.ok(dual.dns.rules.some(r => r.server === server.tag && r.query_type.includes('AAAA')));
    }
    for (const inbound of dual.inbounds.filter(i => i.type === 'tun')) {
      assert.ok(inbound.address.includes('fdfe:dcba:9876::1/126'));
      assert.equal(inbound.route_exclude_address.some(address => /^f[cd]/i.test(address)), false);
    }
    const captured = customizeTemplate(base, {ipv6: true, lanBypass: false});
    assert.ok(captured.inbounds.every(inbound => !Object.hasOwn(inbound, 'route_exclude_address')));
    assert.deepEqual(captured.route.rules, dual.route.rules);
    assert.deepEqual(customizeTemplate(base).dns, base.dns);
  }
});

test('preset and rendered outbound groups contain unique members for alpha.13', () => {
  for (const [path, preset] of Object.entries(PROFILES)) {
    for (const config of [preset, renderConfig(preset, {outbounds: [tcp, udp]})]) {
      for (const group of config.outbounds.filter(item => ['selector', 'urltest'].includes(item.type))) {
        assert.equal(new Set(group.outbounds).size, group.outbounds.length, `${path}: ${group.tag}`);
      }
    }
  }
});

test('Android TUN presets and CLI/browser customization preserve auto_detect_interface without override_android_vpn', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sing-box-android-route-'));
  const output = join(directory, 'android.json');
  try {
    for (const core of CORES) {
      for (const scenario of PLATFORMS.android) {
        const path = profilePath('android', core, scenario);
        const preset = PROFILES[path];
        assert.equal(preset.route.auto_detect_interface, true, `${path} must set route.auto_detect_interface`);
        assert.equal(Object.hasOwn(preset.route, 'override_android_vpn'), false, `${path} must not set route.override_android_vpn`);
        const customized = renderConfig(customizeTemplate(preset, {ipv6: true, lanBypass: false}), {outbounds: [udp]});
        assert.equal(customized.route.auto_detect_interface, true);
        assert.equal(Object.hasOwn(customized.route, 'override_android_vpn'), false);
        const cli = spawnSync(process.execPath, [
          join(ROOT, 'scripts/generate.mjs'), '--platform', 'android', '--core', core, '--dns', scenario,
          '--input', '-', '--output', output,
        ], {encoding: 'utf8', input: links.hy2});
        assert.equal(cli.status, 0, cli.stderr);
        const rendered = JSON.parse(read(output, 'utf8'));
        assert.equal(rendered.route.auto_detect_interface, true);
        assert.equal(Object.hasOwn(rendered.route, 'override_android_vpn'), false);
      }
    }
  } finally { rmSync(directory, {recursive: true, force: true}); }
});

test('QUIC blocking and overlay compatibility are opt-in, ordered and never loop through TUN', () => {
  const CGNAT = {ip_cidr: ['100.64.0.0/10'], action: 'route', outbound: 'direct'};
  for (const [path, base] of Object.entries(PROFILES)) {
    const before = JSON.stringify(base);
    // Defaults: CGNAT and NTP direct, private names via direct DNS, no opt-in objects.
    assert.equal(base.route.rules.filter(r => JSON.stringify(r) === JSON.stringify(CGNAT)).length, 2, path);
    assert.ok(base.route.rules.some(r => r.protocol === 'ntp' && r.outbound === 'direct'), path);
    assert.ok(base.dns.rules.some(r => r.rule_set === 'geosite-private' && r.server === 'direct-dns'), path);
    assert.equal(base.route.rules.some(r => r.network === 'udp'), false, path);
    const quic = customizeTemplate(base, {blockQuic: true});
    const index = quic.route.rules.findIndex(r => r.network === 'udp' && r.port === 443);
    assert.deepEqual(quic.route.rules[index], {network: 'udp', port: 443, action: 'reject', method: 'default', no_drop: true});
    assert.equal(quic.route.rules[index + 1].clash_mode, 'Direct', path);
    assert.ok(quic.route.rules.slice(0, index).some(r => r.ip_is_private === true), 'LAN rules stay ahead of QUIC blocking');
    assert.equal(JSON.stringify(base), before);
  }
  for (const [platform, scenario] of [['linux', 'tun'], ['windows', 'mixed'], ['macos', 'fakeip'], ['macos', 'mixed']]) {
    const base = PROFILES[profilePath(platform, '1.14', scenario)];
    const edited = customizeTemplate(base, {overlay: true, ipv6: true});
    assert.deepEqual(edited.outbounds.find(o => o.tag === 'overlay-direct'), {type: 'direct', tag: 'overlay-direct', inet4_bind_address: '0.0.0.0'});
    assert.deepEqual(edited.dns.servers.find(s => s.tag === 'tailscale-dns'), {type: 'udp', tag: 'tailscale-dns', server: '100.100.100.100', inet4_bind_address: '0.0.0.0'});
    const dnsIndex = edited.dns.rules.findIndex(r => r.server === 'tailscale-dns');
    assert.ok(dnsIndex >= 0 && dnsIndex < edited.dns.rules.findIndex(r => r.clash_mode === 'Direct'));
    assert.equal(edited.route.rules.filter(r => r.outbound === 'overlay-direct').length, 4);
    assert.equal(edited.route.rules.some(r => (r.ip_is_private || r.ip_cidr) && r.outbound === 'direct'), false);
    const resolveIndex = edited.route.rules.findIndex(r => r.action === 'resolve' && r.server === 'tailscale-dns');
    assert.equal(edited.route.rules[resolveIndex].strategy, 'prefer_ipv4');
    assert.ok(resolveIndex < edited.route.rules.findIndex(r => r.ip_is_private === true));
    assert.ok(edited.route.rules.find(r => r.process_name)?.process_name.includes('tailscaled'));
    const rendered = renderConfig(edited, {outbounds: [udp]});
    assert.ok(rendered.outbounds.some(o => o.tag === 'overlay-direct'));
  }
  const tun = PROFILES[profilePath('linux', '1.14', 'tun')];
  assert.throws(() => customizeTemplate(tun, {overlay: true, lanBypass: false}), {code: 'overlay-lan'});
  for (const language of ['zh', 'en']) assert.match(errorMessage(new ConfigError('overlay-lan'), language), /TUN/);
});
