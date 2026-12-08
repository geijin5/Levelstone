/** browsers send Origin on every POST and PUT; a cross-site page must not act in someone's books */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const host = new URL(origin).host;
    if (host === new URL(req.url).host) return true;
    // behind a proxy or tunnel the request's own host can be the internal one: the public address counts too
    return !!process.env.APP_URL && host === new URL(process.env.APP_URL).host;
  } catch {
    return false;
  }
}
