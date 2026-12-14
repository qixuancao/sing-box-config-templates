// Synthetic public node fixtures shared by unit and real-core tests.
export const uuid = '00000000-0000-4000-8000-000000000001';
export const links = {
  naive: 'naive+https://user:p%40ss%3Aword@example.com:443?sni=example.com#Test',
  hy2: 'hy2://user%3Apassword@example.com:443?sni=example.com&obfs=salamander&obfs-password=example-password#Test',
  trojan: 'trojan://p%40ss%3Aword@example.com:443?security=tls&type=ws&host=example.com&path=%2Fproxy#Test',
  ss: 'ss://' + btoa('aes-128-gcm:example-password') + '@example.com:8388#Test',
  vless: `vless://${uuid}@example.com:443?security=tls&type=grpc&serviceName=example&encryption=none#Test`,
};
export const tcp = {type: 'http', tag: 'tcp', server: 'example.com', server_port: 443};
export const udp = {type: 'hysteria2', tag: 'udp', server: 'example.com', server_port: 443, password: 'example-password', tls: {enabled: true}};
export const legacyPassword = 'p#?%41% +@:/\\密码';
export const legacySS = 'ss://' + Buffer.from(`aes-128-gcm:${legacyPassword}@example.com:8388`).toString('base64') + '#Legacy';
export const subStoreLinks = [
  'ss://' + btoa('aes-128-gcm:ab?') + '@example.com:80?udp=0&tfo=1#SS',
  'ss://' + btoa('aes-256-gcm:example-password') + '@example.com:8388?uot=1&udp=1#UOT',
  'hysteria2://example-password@example.com:443?hop-interval=30&sni=example.com&mport=20000-30000&fastopen=1#Hy2',
  `tuic://${uuid}:example-password@example.com:443?allow_insecure=1&fast_open=1&udp=0&congestion_control=bbr#TUIC`,
  'anytls://example-password@example.com:443?security=tls&type=tcp&packetEncoding=none&sni=example.com&fp=chrome&udp=1&network=tcp&allowInsecure=1&insecure=1#Any',
  `vless://${uuid}@example.com:443?security=tls&type=tcp&packetEncoding=none#VLESS`,
  `vmess://${uuid}@example.com:443?security=tls&type=tcp&packetEncoding=packet#VMess`,
  'socks://Og%3D%3D@example.com:1080#香港 01',
].join('\n');
