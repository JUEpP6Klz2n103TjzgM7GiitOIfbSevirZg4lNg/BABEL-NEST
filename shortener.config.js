/**
 * Advanced option: short links are only enabled for custom domains.
 *
 * By default sharing uses the original bookmark URL. To opt in, attach your
 * custom domain to this Worker and set:
 *   enabled: true,
 *   customDomain: 'short.example.com',
 *   instanceId: '' // optional; falls back to the workers.dev label or "neonmark"
 */
export const SHORTENER_CONFIG = {
  enabled: false,
  customDomain: '',
  instanceId: '',
};

const INSTANCE_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

function cleanHostname(input) {
  return String(input ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/\/.*$/, '');
}

export function isShortenerEnabled(hostname = '', config = SHORTENER_CONFIG) {
  if (config?.enabled !== true) return false;
  const host = cleanHostname(hostname);
  const custom = cleanHostname(config.customDomain);
  return Boolean(host && custom && host === custom && !custom.endsWith('.workers.dev'));
}

export function resolveInstanceId(hostname = '', configured = SHORTENER_CONFIG.instanceId) {
  const explicit = String(configured ?? '').trim().toLowerCase();
  if (INSTANCE_RE.test(explicit)) return explicit;
  const host = cleanHostname(hostname);
  if (host.endsWith('.workers.dev')) {
    const label = host.slice(0, -'.workers.dev'.length).split('.')[0] ?? '';
    if (INSTANCE_RE.test(label)) return label;
  }
  return 'neonmark';
}
