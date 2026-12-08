/**
 * The US federal income tax forms a business files, and the lines its income and expenses go on.
 * Line numbers follow the 2025 forms; the IRS renumbers lines now and then, so the worksheet says
 * which year's form it follows and tells the reader to check against the current one.
 *
 * This is a worksheet for the business and its tax preparer, not a return: nothing here is filed.
 */
import type { AccountType } from "@/lib/services/lists";

export type TaxFormKey = "schedule_c" | "f1065" | "f1120s" | "f1120" | "f990" | "none";
export type TaxLine = { code: string; label: string; section: "income" | "expense"; note?: string };
export type TaxForm = { key: TaxFormKey; name: string; who: string; lines: TaxLine[]; other: string };

export const FORMS_YEAR = 2025;

/** what kind of income or expense an account is; each form puts each kind on one of its lines */
type Kind =
  | "gross_receipts" | "returns" | "cogs" | "other_income" | "interest_income" | "dividends"
  | "advertising" | "car_truck" | "commissions" | "contract_labor" | "depreciation" | "employee_benefits"
  | "insurance" | "interest_expense" | "legal_professional" | "office" | "pension" | "rent_equipment"
  | "rent_property" | "repairs" | "supplies" | "taxes_licenses" | "travel" | "meals" | "utilities" | "wages"
  | "bad_debts" | "charitable" | "other_expense" | "nondeductible";

/** not on the form: fines and penalties, for example. Every form has it. */
export const NOT_ON_FORM: TaxLine = { code: "none", label: "Not on the form (not deductible)", section: "expense" };

const income = (code: string, label: string): TaxLine => ({ code, label, section: "income" });
const expense = (code: string, label: string, note?: string): TaxLine => ({ code, label, section: "expense", ...(note ? { note } : {}) });

export const TAX_FORMS: Record<Exclude<TaxFormKey, "none">, TaxForm & { map: Partial<Record<Kind, string>> }> = {
  schedule_c: {
    key: "schedule_c", name: "Schedule C (Form 1040)", who: "Sole proprietors and single-member LLCs", other: "27a",
    lines: [
      income("1", "Line 1: Gross receipts or sales"), income("2", "Line 2: Returns and allowances"), income("4", "Line 4: Cost of goods sold"),
      income("6", "Line 6: Other income"),
      expense("8", "Line 8: Advertising"), expense("9", "Line 9: Car and truck expenses"), expense("10", "Line 10: Commissions and fees"),
      expense("11", "Line 11: Contract labor"), expense("13", "Line 13: Depreciation"), expense("14", "Line 14: Employee benefit programs"),
      expense("15", "Line 15: Insurance (other than health)"), expense("16b", "Line 16b: Interest (other)"), expense("17", "Line 17: Legal and professional services"),
      expense("18", "Line 18: Office expense"), expense("19", "Line 19: Pension and profit-sharing plans"),
      expense("20a", "Line 20a: Rent or lease (vehicles, machinery, equipment)"), expense("20b", "Line 20b: Rent or lease (other business property)"),
      expense("21", "Line 21: Repairs and maintenance"), expense("22", "Line 22: Supplies"), expense("23", "Line 23: Taxes and licenses"),
      expense("24a", "Line 24a: Travel"), expense("24b", "Line 24b: Deductible meals", "Usually only 50% of business meals is deductible. The total here is the full amount spent."),
      expense("25", "Line 25: Utilities"), expense("26", "Line 26: Wages"), expense("27a", "Line 27a: Other expenses (list them in Part V)"),
    ],
    map: {
      gross_receipts: "1", returns: "2", cogs: "4", other_income: "6", interest_income: "6", dividends: "6",
      advertising: "8", car_truck: "9", commissions: "10", contract_labor: "11", depreciation: "13", employee_benefits: "14", insurance: "15",
      interest_expense: "16b", legal_professional: "17", office: "18", pension: "19", rent_equipment: "20a", rent_property: "20b", repairs: "21",
      supplies: "22", taxes_licenses: "23", travel: "24a", meals: "24b", utilities: "25", wages: "26",
    },
  },
  f1065: {
    key: "f1065", name: "Form 1065", who: "Partnerships and multi-member LLCs", other: "21",
    lines: [
      income("1a", "Line 1a: Gross receipts or sales"), income("1b", "Line 1b: Returns and allowances"), income("2", "Line 2: Cost of goods sold"),
      income("7", "Line 7: Other income"),
      expense("9", "Line 9: Salaries and wages"), expense("10", "Line 10: Guaranteed payments to partners"), expense("11", "Line 11: Repairs and maintenance"),
      expense("12", "Line 12: Bad debts"), expense("13", "Line 13: Rent"), expense("14", "Line 14: Taxes and licenses"), expense("15", "Line 15: Interest"),
      expense("16a", "Line 16a: Depreciation"), expense("18", "Line 18: Retirement plans"), expense("19", "Line 19: Employee benefit programs"),
      expense("21", "Line 21: Other deductions (attach a statement)", "Meals are usually only 50% deductible; the total here is the full amount spent."),
    ],
    map: {
      gross_receipts: "1a", returns: "1b", cogs: "2", other_income: "7", interest_income: "7", dividends: "7",
      wages: "9", repairs: "11", bad_debts: "12", rent_equipment: "13", rent_property: "13", taxes_licenses: "14", interest_expense: "15",
      depreciation: "16a", pension: "18", employee_benefits: "19",
    },
  },
  f1120s: {
    key: "f1120s", name: "Form 1120-S", who: "S corporations", other: "20",
    lines: [
      income("1a", "Line 1a: Gross receipts or sales"), income("1b", "Line 1b: Returns and allowances"), income("2", "Line 2: Cost of goods sold"),
      income("5", "Line 5: Other income"),
      expense("7", "Line 7: Compensation of officers"), expense("8", "Line 8: Salaries and wages"), expense("9", "Line 9: Repairs and maintenance"),
      expense("10", "Line 10: Bad debts"), expense("11", "Line 11: Rents"), expense("12", "Line 12: Taxes and licenses"), expense("13", "Line 13: Interest"),
      expense("14", "Line 14: Depreciation"), expense("16", "Line 16: Advertising"), expense("17", "Line 17: Pension and profit-sharing plans"),
      expense("18", "Line 18: Employee benefit programs"),
      expense("20", "Line 20: Other deductions (attach a statement)", "Meals are usually only 50% deductible; the total here is the full amount spent."),
    ],
    map: {
      gross_receipts: "1a", returns: "1b", cogs: "2", other_income: "5", interest_income: "5", dividends: "5",
      wages: "8", repairs: "9", bad_debts: "10", rent_equipment: "11", rent_property: "11", taxes_licenses: "12", interest_expense: "13",
      depreciation: "14", advertising: "16", pension: "17", employee_benefits: "18",
    },
  },
  f1120: {
    key: "f1120", name: "Form 1120", who: "C corporations", other: "26",
    lines: [
      income("1a", "Line 1a: Gross receipts or sales"), income("1b", "Line 1b: Returns and allowances"), income("2", "Line 2: Cost of goods sold"),
      income("4", "Line 4: Dividends"), income("5", "Line 5: Interest"), income("10", "Line 10: Other income"),
      expense("12", "Line 12: Compensation of officers"), expense("13", "Line 13: Salaries and wages"), expense("14", "Line 14: Repairs and maintenance"),
      expense("15", "Line 15: Bad debts"), expense("16", "Line 16: Rents"), expense("17", "Line 17: Taxes and licenses"), expense("18", "Line 18: Interest"),
      expense("19", "Line 19: Charitable contributions"), expense("20", "Line 20: Depreciation"), expense("22", "Line 22: Advertising"),
      expense("23", "Line 23: Pension and profit-sharing plans"), expense("24", "Line 24: Employee benefit programs"),
      expense("26", "Line 26: Other deductions (attach a statement)", "Meals are usually only 50% deductible; the total here is the full amount spent."),
    ],
    map: {
      gross_receipts: "1a", returns: "1b", cogs: "2", dividends: "4", interest_income: "5", other_income: "10",
      wages: "13", repairs: "14", bad_debts: "15", rent_equipment: "16", rent_property: "16", taxes_licenses: "17", interest_expense: "18",
      charitable: "19", depreciation: "20", advertising: "22", pension: "23", employee_benefits: "24",
    },
  },
  f990: {
    key: "f990", name: "Form 990", who: "Tax-exempt nonprofits", other: "24",
    lines: [
      income("1", "Part VIII line 1: Contributions, gifts and grants"), income("2", "Part VIII line 2: Program service revenue"),
      income("3", "Part VIII line 3: Investment income"), income("10", "Part VIII line 10c: Cost of goods sold (subtracted)"), income("11", "Part VIII line 11: Other revenue"),
      expense("5", "Part IX line 5: Compensation of officers and directors"), expense("7", "Part IX line 7: Other salaries and wages"),
      expense("8", "Part IX line 8: Pension plan contributions"), expense("9", "Part IX line 9: Other employee benefits"),
      expense("11", "Part IX line 11: Fees for services"), expense("12", "Part IX line 12: Advertising and promotion"),
      expense("13", "Part IX line 13: Office expenses"), expense("16", "Part IX line 16: Occupancy"), expense("17", "Part IX line 17: Travel"),
      expense("20", "Part IX line 20: Interest"), expense("22", "Part IX line 22: Depreciation"), expense("23", "Part IX line 23: Insurance"),
      expense("24", "Part IX line 24: Other expenses (itemize)"),
    ],
    map: {
      gross_receipts: "2", returns: "2", cogs: "10", other_income: "11", interest_income: "3", dividends: "3",
      wages: "7", pension: "8", employee_benefits: "9", legal_professional: "11", contract_labor: "11", commissions: "11",
      advertising: "12", office: "13", supplies: "13", rent_property: "16", rent_equipment: "16", utilities: "16", travel: "17",
      interest_expense: "20", depreciation: "22", insurance: "23",
    },
  },
};

export const FORM_KEYS = Object.keys(TAX_FORMS) as Exclude<TaxFormKey, "none">[];

/** the form a business files, from its business type (Settings → Company); an LLC is taken as single-member */
export function defaultFormFor(entityType: string | null | undefined): Exclude<TaxFormKey, "none"> {
  switch (entityType) {
    case "partnership": return "f1065";
    case "s_corp": return "f1120s";
    case "c_corp": return "f1120";
    case "nonprofit": return "f990";
    default: return "schedule_c";
  }
}

const has = (s: string, re: RegExp) => re.test(s);

/** what kind of income or expense an account is, from its type, detail type and name */
function kindOf(a: { account_type: AccountType | string; detail_type: string; name: string }): Kind | null {
  const s = `${a.detail_type} ${a.name}`.toLowerCase().replace(/_/g, " ");
  switch (a.account_type) {
    case "income":
      return has(s, /discount|refund|return/) ? "returns" : "gross_receipts";
    case "other_income":
      return has(s, /interest/) ? "interest_income" : has(s, /dividend/) ? "dividends" : "other_income";
    case "cost_of_goods_sold":
      return "cogs";
    case "expense":
    case "other_expense":
      if (has(s, /penalt|fine/)) return "nondeductible";
      if (has(s, /depreciat|amortiz/)) return "depreciation";
      if (has(s, /advertis|promot|marketing/)) return "advertising";
      if (has(s, /\bmeal|entertain/)) return "meals";
      if (has(s, /travel|lodging|airfare/)) return "travel";
      if (has(s, /\bauto\b|vehicle|\bcar\b|truck|fuel|gas\b|mileage|parking/)) return "car_truck";
      if (has(s, /commission/)) return "commissions";
      if (has(s, /contract|subcontract|freelanc/)) return "contract_labor";
      if (has(s, /pension|retire|401/)) return "pension";
      if (has(s, /benefit|health/)) return "employee_benefits";
      if (has(s, /insurance/)) return "insurance";
      if (has(s, /interest/)) return "interest_expense";
      if (has(s, /legal|professional|accounting|bookkeep/)) return "legal_professional";
      if (has(s, /rent|lease/)) return has(s, /equipment|machinery|vehicle/) ? "rent_equipment" : "rent_property";
      if (has(s, /repair|maintenance/)) return "repairs";
      if (has(s, /utilit|electric|water|phone|internet/)) return "utilities";
      if (has(s, /payroll|wage|salar/)) return "wages";
      if (has(s, /bad debt/)) return "bad_debts";
      if (has(s, /charit|donat/)) return "charitable";
      if (has(s, /licens|permit|taxes|tax paid|taxes paid/)) return "taxes_licenses";
      if (has(s, /suppl/)) return "supplies";
      if (has(s, /office|software|postage|admin|printing/)) return "office";
      return "other_expense";
    default:
      return null; // balance sheet accounts aren't on the income part of the form
  }
}

/** the line an account goes on when the user hasn't chosen one */
export function defaultLine(form: Exclude<TaxFormKey, "none">, a: { account_type: string; detail_type: string; name: string }): string | null {
  const k = kindOf(a);
  if (!k) return null;
  if (k === "nondeductible") return NOT_ON_FORM.code;
  const f = TAX_FORMS[form];
  if (f.map[k]) return f.map[k]!;
  // anything a form has no line for: its "other" line, on the income or expense side
  return ["gross_receipts", "returns", "cogs", "other_income", "interest_income", "dividends"].includes(k)
    ? f.lines.filter((l) => l.section === "income").at(-1)!.code
    : f.other;
}

/** the line an account goes on: the user's choice for this form, else the automatic one */
export function lineFor(form: Exclude<TaxFormKey, "none">, a: { account_type: string; detail_type: string; name: string; tax_line: string | null }): string | null {
  const [f, code] = a.tax_line?.split(":") ?? [];
  if (f === form && code && (code === NOT_ON_FORM.code || TAX_FORMS[form].lines.some((l) => l.code === code))) return code;
  return defaultLine(form, a);
}

export const lineLabel = (form: Exclude<TaxFormKey, "none">, code: string) =>
  code === NOT_ON_FORM.code ? NOT_ON_FORM.label : TAX_FORMS[form].lines.find((l) => l.code === code)?.label ?? code;

/** P&L account types: the ones that go on a tax form's income section */
export const TAX_ACCOUNT_TYPES = ["income", "other_income", "cost_of_goods_sold", "expense", "other_expense"] as const;
