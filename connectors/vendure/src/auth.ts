import { SignInError, type AuthField, type ConnectorAuth } from '@tallyui/core';

import { readVendureCapabilities } from './capabilities';

const LOGIN = `mutation Login($email: String!, $password: String!) {
  login(username: $email, password: $password) {
    __typename
    ... on CurrentUser { id }
    ... on ErrorResult { errorCode message }
  }
}`;

type LoginBody = { data?: { login?: { __typename: string; errorCode?: string; message?: string } }; errors?: { message: string }[] };

// Signs in on the Admin API; the session token comes back in the vendure-auth-token header.
// Vendure sessions roll forward on use, so there is no expiresAt.
export const vendureSignIn: NonNullable<ConnectorAuth['signIn']> = async (baseUrl, { email, password }, init = {}) => {
  const doFetch = init.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await doFetch(`${baseUrl}/admin-api`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: init.signal,
      body: JSON.stringify({ query: LOGIN, variables: { email, password } }),
    });
  } catch (error) {
    if ((error as { name?: unknown })?.name === 'AbortError' || init.signal?.aborted) throw error;
    throw new SignInError('failed', `Could not reach Vendure at ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let body: LoginBody;
  try {
    body = await res.json();
  } catch {
    throw new SignInError('server_error', `Vendure sent an unreadable response (HTTP ${res.status})`, res.status);
  }
  if (!res.ok) throw new SignInError('server_error', body?.errors?.[0]?.message ?? `Vendure sign-in failed (HTTP ${res.status})`, res.status);
  const login = body?.data?.login;
  if (body?.errors?.length || !login) {
    throw new SignInError('server_error', body?.errors?.[0]?.message ?? `Vendure sign-in failed (HTTP ${res.status})`, res.status);
  }
  if (login.errorCode === 'INVALID_CREDENTIALS_ERROR') throw new SignInError('invalid_credentials', login.message ?? 'Invalid email or password');
  // Native email/password auth is disabled on the server, so it needs a sign-in flow this connector can't do.
  if (login.errorCode === 'NATIVE_AUTH_STRATEGY_ERROR') throw new SignInError('unsupported', login.message ?? 'Native email and password sign-in is disabled on this Vendure server');
  if (login.__typename !== 'CurrentUser') throw new SignInError('server_error', login.message ?? `Vendure sign-in failed (${login.__typename})`, res.status);
  const token = res.headers.get('vendure-auth-token');
  if (!token) {
    throw new SignInError('unsupported', "Vendure signed in but sent no 'vendure-auth-token' header. Add 'bearer' to the server's authOptions.tokenMethod. This connector reads the default header name, so a server that renames authOptions.authTokenHeaderKey also gives this error.");
  }
  // A capabilities read that fails never fails the sign-in: the capabilities are then unknown.
  // Use the till's own headers so a multi-channel server answers for the till's channel (#1819).
  const capabilities = await readVendureCapabilities(baseUrl, vendureAuth.getHeaders({ ...init.credentials, kind: 'password', token }), { fetch: doFetch, signal: init.signal })
    .catch(() => undefined);
  return { token, expiresAt: undefined, capabilities };
};

// Warns once per module lifetime when a caller still relies on the deprecated auth_token alias.
let warnedAuthToken = false;

export type VendureCredentialKind = 'password' | 'api-key';
/** What a Vendure till stores: `kind` says which credential it chose (absent on credentials saved before 3.2.0). */
export interface VendureCredentials {
  kind?: VendureCredentialKind;
  url: string;
  email?: string; password?: string; // sign-in form only, never sent as headers
  token?: string; // from signIn, for kind 'password'
  api_key?: string; // the device key, for kind 'api-key'
  channel_token?: string;
}

export const vendureAuthFieldSets: Record<VendureCredentialKind, AuthField[]> = {
  password: [
    { key: 'url', label: 'Backend URL', type: 'url', placeholder: 'https://my-vendure-server.com', required: true },
    { key: 'email', label: 'Email', type: 'text', required: true },
    { key: 'password', label: 'Password', type: 'password', required: true },
    { key: 'channel_token', label: 'Channel token (optional)', type: 'text' },
  ],
  'api-key': [
    { key: 'url', label: 'Backend URL', type: 'url', placeholder: 'https://my-vendure-server.com', required: true },
    { key: 'api_key', label: 'Device key', type: 'password', required: true },
    { key: 'channel_token', label: 'Channel token (optional)', type: 'text' },
  ],
};

export const vendureAuth: ConnectorAuth & { fieldSets: Record<VendureCredentialKind, AuthField[]> } = {
  type: 'Vendure Admin API',
  fields: vendureAuthFieldSets.password,
  fieldSets: vendureAuthFieldSets,
  // Without kind, an API key (Vendure 3.6+) wins over a session token; channel_token selects a non-default channel.
  // auth_token is the deprecated name for token, kept so existing apps keep working.
  getHeaders: (credentials): Record<string, string> => {
    if (credentials.token === undefined && credentials.auth_token !== undefined && !warnedAuthToken) {
      warnedAuthToken = true;
      console.warn("@tallyui/connector-vendure: the 'auth_token' credential is deprecated; store the credential as 'token' instead.");
    }
    const token = credentials.kind === 'api-key' ? undefined : credentials.token ?? credentials.auth_token;
    const apiKey = credentials.kind === 'password' ? undefined : credentials.api_key;
    return {
      ...(apiKey ? { 'vendure-api-key': apiKey } : token ? { Authorization: `Bearer ${token}` } : {}),
      ...(credentials.channel_token ? { 'vendure-token': credentials.channel_token } : {}),
    };
  },
  signIn: vendureSignIn,
};
