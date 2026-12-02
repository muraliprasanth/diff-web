// The one Content-Security-Policy, shared by index.html (meta) and public/_headers.
// frame-ancestors is ignored in a <meta> CSP, so it lives only in _headers.
export const CSP_META = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
export const CSP_HEADER = `${CSP_META}; frame-ancestors 'none'`;
