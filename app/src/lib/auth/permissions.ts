import { UserError } from "@/lib/services/lists";

/**
 * Who may do what. The database enforces the same rules with RLS (0001_init.sql, "row level
 * security"); this copy exists so the app can hide buttons and give a clear message instead of a
 * policy error. If the two ever disagree, the database wins. test/permissions.test.ts checks both.
 */
export type Role = "admin" | "standard" | "accountant" | "reports_only" | "time_only" | "staff";
export type Action =
  | "read"            // see the books
  | "write"           // create, edit, void transactions and lists
  | "write_time"      // time entries only
  | "manage_company"  // company settings, closing date
  | "manage_members"  // invite, change roles, remove
  | "read_audit"      // the audit log
  | "export_books"    // the whole-books download
  | "shop"            // counter work: scan and count stock, checklists, book catering
  | "self";           // your own settings, such as alerts

const RULES: Record<Action, readonly Role[]> = {
  read: ["admin", "standard", "accountant", "reports_only", "time_only"],
  write: ["admin", "standard", "accountant"],
  write_time: ["admin", "standard", "accountant", "time_only"],
  manage_company: ["admin"],
  manage_members: ["admin"],
  read_audit: ["admin", "accountant"],
  export_books: ["admin", "accountant"],
  shop: ["admin", "standard", "accountant", "staff"],
  self: ["admin", "standard", "accountant", "reports_only", "time_only", "staff"],
};

export const can = (role: Role | null | undefined, action: Action): boolean => !!role && RULES[action].includes(role);

export class Forbidden extends UserError {
  constructor(action: Action) {
    super(action === "write" ? "Your role can view these books but not change them." : action === "shop" ? "Your role can view this but not change it." : "Your role doesn't allow that. Ask an admin.");
  }
}

export function assertCan(role: Role | null | undefined, action: Action) {
  if (!can(role, action)) throw new Forbidden(action);
}

export { RULES as PERMISSION_RULES };
