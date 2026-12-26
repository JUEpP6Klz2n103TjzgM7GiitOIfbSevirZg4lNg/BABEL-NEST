const textEncoder = new TextEncoder();

export interface ParsedInvite {
  groupId: string;
  inviteId: string;
  inviteSecret: string;
}

export interface InviteBundle extends ParsedInvite {
  otp: string;
  otpDisplay: string;
  proof: string;
  verifier: string;
  wrappedKey: string;
  url: string;
  ttlSeconds: number;
  expiresAt?: number;
}

export class InviteClaimError extends Error {
  readonly code: string;
  readonly attemptsRemaining?: number;
  constructor(code: string, attemptsRemaining?: number) {
    super(code);
    this.code = code;
    this.attemptsRemaining = attemptsRemaining;
  }
}

function bs(data: Uint8Array): BufferSource {
  return data as unknown as BufferSource;
}

export function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromB64url(text: string): Uint8Array {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bs(data)));
}

const INVITE_RE =
  /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{43})$/;
const FRAGMENT_PREFIX = '#invite=';
const URL_PARAM = 'invite=';

/** Parse `#invite=<groupId>.<inviteId>.<inviteSecret>` from a link, hash or raw value. */
export function parseInvite(input: string): ParsedInvite | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let raw = '';
  const hashAt = trimmed.indexOf(FRAGMENT_PREFIX);
  if (hashAt >= 0) {
    raw = trimmed.slice(hashAt + FRAGMENT_PREFIX.length).split(/[&#\s]/)[0] ?? '';
  } else if (trimmed.startsWith('invite=')) {
    raw = trimmed.slice(URL_PARAM.length).split(/[&#\s]/)[0] ?? '';
  } else if (/^[A-Za-z0-9_.-]+$/.test(trimmed)) {
    raw = trimmed;
  } else {
    return null;
  }
  const match = INVITE_RE.exec(raw);
  if (!match) return null;
  return { groupId: match[1], inviteId: match[2], inviteSecret: match[3] };
}

export function inviteShareUrl(invite: ParsedInvite): string {
  return `${location.origin}${location.pathname}#invite=${invite.groupId}.${invite.inviteId}.${invite.inviteSecret}`;
}

export function normalizeOtp(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  return digits.length === 6 ? digits : null;
}

function formatOtp(otp: string): string {
  return otp.length === 6 ? `${otp.slice(0, 3)} ${otp.slice(3)}` : otp;
}

function randomOtp(): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return String(value[0] % 1_000_000).padStart(6, '0');
}

async function inviteProof(inviteSecret: string, otp: string): Promise<string> {
  return b64url(
    await sha256(textEncoder.encode(`NEONMARK-INVITE-PROOF-v1\n${inviteSecret}\n${otp}`)),
  );
}

async function wrapKey(inviteSecret: string, otp: string): Promise<CryptoKey> {
  const raw = await sha256(
    textEncoder.encode(`NEONMARK-INVITE-KEY-v1\n${inviteSecret}\n${otp}`),
  );
  return crypto.subtle.importKey('raw', bs(raw), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/** Create a fresh one-time invite. The long-term sync key never leaves the device unwrapped. */
export async function createInviteBundle(
  groupId: string,
  keyCode: string,
  ttlSeconds: number,
): Promise<InviteBundle> {
  const rawKey = fromB64url(keyCode);
  if (rawKey.byteLength !== 32) throw new Error('INVALID_KEY');
  const inviteSecret = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const inviteId = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const otp = randomOtp();
  const proof = await inviteProof(inviteSecret, otp);
  const verifier = b64url(await sha256(textEncoder.encode(proof)));
  const key = await wrapKey(inviteSecret, otp);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: bs(iv), additionalData: bs(textEncoder.encode(groupId)) },
      key,
      bs(rawKey),
    ),
  );
  const wrappedKey = b64url(concatBytes(iv, cipher));
  const parsed: ParsedInvite = { groupId, inviteId, inviteSecret };
  return {
    ...parsed,
    otp,
    otpDisplay: formatOtp(otp),
    proof,
    verifier,
    wrappedKey,
    url: inviteShareUrl(parsed),
    ttlSeconds,
  };
}

export interface ClaimResult {
  keyCode: string;
}

export async function claimInvite(
  invite: ParsedInvite,
  otpInput: string,
): Promise<ClaimResult> {
  const otp = normalizeOtp(otpInput);
  if (!otp) throw new InviteClaimError('invalid_otp');
  const proof = await inviteProof(invite.inviteSecret, otp);
  let response: Response;
  try {
    response = await fetch(
      `/api/sync/${encodeURIComponent(invite.groupId)}/enroll`,
      {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteId: invite.inviteId, proof }),
        cache: 'no-store',
        credentials: 'same-origin',
      },
    );
  } catch {
    throw new InviteClaimError('network');
  }
  let data: { wrappedKey?: unknown; error?: unknown; attemptsRemaining?: unknown } = {};
  try {
    data = (await response.json()) as typeof data;
  } catch {
    data = {};
  }
  if (!response.ok) {
    const remaining =
      typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : undefined;
    throw new InviteClaimError(
      typeof data.error === 'string' ? data.error : `http_${response.status}`,
      remaining,
    );
  }
  if (typeof data.wrappedKey !== 'string') throw new InviteClaimError('invite_invalid');
  try {
    const wrapped = fromB64url(data.wrappedKey);
    if (wrapped.byteLength < 28) throw new Error('SHORT');
    const key = await wrapKey(invite.inviteSecret, otp);
    const rawKey = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: bs(wrapped.subarray(0, 12)),
          additionalData: bs(textEncoder.encode(invite.groupId)),
        },
        key,
        bs(wrapped.subarray(12)),
      ),
    );
    if (rawKey.byteLength !== 32) throw new Error('BAD_KEY');
    return { keyCode: b64url(rawKey) };
  } catch {
    throw new InviteClaimError('decrypt');
  }
}
