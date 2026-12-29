/**
 * The pages shop staff may open. Anything else sends them to their Home. The database is the real
 * wall (0035_staff.sql: staff read nothing they aren't given); this keeps them off pages that would
 * only show empty tables or errors.
 */
/** the header the proxy puts the page's address in */
export const PATH_HEADER = "x-levelstone-path";

const ID = "[0-9a-fA-F-]{36}";
const STAFF_PAGES = [
  /^\/$/,
  new RegExp(`^/stock(/(scan|shopping|alerts|labels|count(/${ID})?|${ID}))?$`),
  new RegExp(`^/checklists(/(history|readings|report|runs/${ID}))?$`),
  new RegExp(`^/catering(/(new|${ID}(/edit)?))?$`),
  /^\/feedback$/,
  new RegExp(`^/recipes(/(allergens|${ID}))?$`),
  /^\/training$/,
  new RegExp(`^/rewards(/(scan|${ID}))?$`),
];
export const staffMayOpen = (path: string | null | undefined) => !path || STAFF_PAGES.some((r) => r.test(path.replace(/\/+$/, "") || "/"));
