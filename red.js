const os = require('node:os');

// Dirección de este equipo en la red wifi, para que un teléfono pueda abrir la plataforma.
function ipLocal() {
  const virtual = /vethernet|virtual|vmware|vbox|docker|wsl|^br-|^veth|^utun|tailscale|zerotier/i;
  const ips = Object.entries(os.networkInterfaces()).filter(([n]) => !virtual.test(n))
    .flatMap(([, d]) => d).filter(d => d.family === 'IPv4' && !d.internal && !d.address.startsWith('169.254.')).map(d => d.address);
  return ips.find(i => i.startsWith('192.168.')) || ips[0] || null;
}

module.exports = { ipLocal };
