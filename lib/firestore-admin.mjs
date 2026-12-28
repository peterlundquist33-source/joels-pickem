/* Minimal Firestore Admin-bypass client for Node, no third-party deps —
 * matching tsg-pickem's "no third-party deps" convention for its own
 * fetch scripts. Mints its own Google OAuth access token straight from a
 * service-account key (RS256-signed JWT, exchanged at Google's token
 * endpoint) using only Node's built-in `crypto` and `fetch`. This is the
 * trusted-backend path Phase 3 needs: a service-account-authorized request
 * is IAM-authorized, not Firebase-Auth-authorized, so it bypasses Firestore
 * Security Rules entirely — the same bypass `gog api call firestore v1 ...`
 * uses interactively, just reachable unattended from GitHub Actions with a
 * credential stored as a repo secret (FIRESTORE_SERVICE_ACCOUNT_KEY) instead
 * of a live gog session.
 *
 * Deliberately tiny: just enough of the Firestore REST API (get, runQuery
 * over a collection, commit) and just enough JSON<->Firestore-value
 * conversion for this project's own document shapes (strings, numbers,
 * ints, bools, null, maps — no arrays, no bytes, no geopoints, none of
 * which this project's documents ever use).
 */
import crypto from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/datastore';

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** key: a parsed service-account JSON key object (client_email, private_key,
 * ...). -> a short-lived OAuth2 access token string, scoped to Firestore. */
export async function mintAccessToken(key) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: key.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(key.private_key).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const jwt = `${unsigned}.${signature}`;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`token exchange failed: ${res.status} ${JSON.stringify(json)}`);
  return json.access_token;
}

// ---- plain JS <-> Firestore REST wire-format values -----------------------

export function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = toFirestoreValue(val);
    return { mapValue: { fields } };
  }
  throw new Error(`toFirestoreValue: unsupported type for ${JSON.stringify(v)}`);
}

export function fromFirestoreValue(v) {
  if (!v || v.nullValue !== undefined) return null;
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return v.doubleValue;
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.arrayValue !== undefined) return (v.arrayValue.values || []).map(fromFirestoreValue);
  if (v.mapValue !== undefined) return fromFields(v.mapValue.fields || {});
  return null;
}

export function fromFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = fromFirestoreValue(v);
  return out;
}

export function toFields(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = toFirestoreValue(v);
  return out;
}

// ---- a small REST client bound to one project/token ------------------------

export class FirestoreAdmin {
  constructor({ projectId, accessToken }) {
    this.base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
    this.accessToken = accessToken;
  }

  async request(method, path, body) {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.accessToken}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Firestore ${method} ${path} failed: ${res.status} ${JSON.stringify(json)}`);
    return json;
  }

  /** -> plain object of fields, or null if the doc doesn't exist. */
  async getDoc(path) {
    try {
      const doc = await this.request('GET', `/${path}`);
      return fromFields(doc.fields);
    } catch (err) {
      if (String(err.message).includes('"status":"NOT_FOUND"') || String(err.message).includes(' 404 ')) return null;
      throw err;
    }
  }

  /** List every document directly in a (sub)collection. -> [{id, data}]. */
  async listCollection(collectionPath) {
    const out = [];
    let pageToken;
    do {
      const qs = new URLSearchParams({ pageSize: '300' });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await this.request('GET', `/${collectionPath}?${qs}`);
      for (const doc of res.documents || []) {
        out.push({ id: doc.name.split('/').pop(), data: fromFields(doc.fields) });
      }
      pageToken = res.nextPageToken;
    } while (pageToken);
    return out;
  }

  /** Full-document overwrite (like a client .set()), bypassing rules. */
  async setDoc(path, data) {
    return this.request('PATCH', `/${path}`, { fields: toFields(data) });
  }

  async deleteDoc(path) {
    return this.request('DELETE', `/${path}`);
  }
}
