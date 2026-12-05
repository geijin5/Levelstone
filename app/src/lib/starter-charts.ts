/**
 * Starter charts of accounts by kind of business. Every company gets the base chart (bank, A/R,
 * A/P, equity, the system accounts and common expenses); a kind adds the accounts that business
 * usually needs on day one. Written for this app; the names are ordinary bookkeeping terms.
 * Client-safe: the setup form shows what each kind adds.
 */
export type SeedAccount = { name: string; type: string; detail: string; role?: string; number?: string };

export const CHART_KINDS = {
  general: {
    label: "General business",
    blurb: "Just the basics. Add accounts as you need them.",
    accounts: [] as SeedAccount[],
  },
  services: {
    label: "Consulting and professional services",
    blurb: "Fees, reimbursed client costs, licences and professional development.",
    accounts: [
      { name: "Consulting fees", type: "income", detail: "service_fee_income", number: "4010" },
      { name: "Reimbursed client expenses", type: "income", detail: "other_primary_income", number: "4020" },
      { name: "Legal and professional fees", type: "expense", detail: "legal_professional_fees", number: "6100" },
      { name: "Licences and memberships", type: "expense", detail: "dues_subscriptions", number: "6110" },
      { name: "Professional development", type: "expense", detail: "office_general_admin", number: "6120" },
      { name: "Client costs to rebill", type: "expense", detail: "other_miscellaneous_service_cost", number: "6130" },
    ],
  },
  creative: {
    label: "Design, creative and agency",
    blurb: "Project fees, retainers, freelancers on projects, production and stock assets.",
    accounts: [
      { name: "Project fees", type: "income", detail: "service_fee_income", number: "4010" },
      { name: "Retainers", type: "income", detail: "service_fee_income", number: "4030" },
      { name: "Freelancers on projects", type: "cost_of_goods_sold", detail: "cost_of_labor_cos", number: "5010" },
      { name: "Printing and production", type: "cost_of_goods_sold", detail: "supplies_materials_cogs", number: "5020" },
      { name: "Stock assets and fonts", type: "expense", detail: "office_general_admin", number: "6140" },
      { name: "Computers and equipment", type: "fixed_asset", detail: "machinery_and_equipment", number: "1510" },
    ],
  },
  retail: {
    label: "Retail and online store",
    blurb: "Store and shipping income, returns, merchant fees, packaging and shipping costs.",
    accounts: [
      { name: "Online store sales", type: "income", detail: "sales_of_product_income", number: "4110" },
      { name: "Shipping charged to customers", type: "income", detail: "other_primary_income", number: "4120" },
      { name: "Returns and refunds", type: "income", detail: "discounts_refunds_given", number: "4910" },
      { name: "Shipping and delivery", type: "cost_of_goods_sold", detail: "shipping_freight_delivery_cos", number: "5030" },
      { name: "Packaging", type: "cost_of_goods_sold", detail: "supplies_materials_cogs", number: "5040" },
      { name: "Inventory shrinkage", type: "cost_of_goods_sold", detail: "other_costs_of_service_cos", number: "5050" },
      { name: "Merchant and marketplace fees", type: "expense", detail: "bank_charges", number: "6150" },
      { name: "Gift cards outstanding", type: "other_current_liability", detail: "other_current_liabilities", number: "2300" },
    ],
  },
  food: {
    label: "Restaurant, café or catering",
    blurb: "Food, drink and catering sales, ingredient costs, tips and delivery-app fees.",
    accounts: [
      { name: "Food sales", type: "income", detail: "sales_of_product_income", number: "4130" },
      { name: "Drink sales", type: "income", detail: "sales_of_product_income", number: "4140" },
      { name: "Catering", type: "income", detail: "service_fee_income", number: "4150" },
      { name: "Food costs", type: "cost_of_goods_sold", detail: "supplies_materials_cogs", number: "5060" },
      { name: "Drink costs", type: "cost_of_goods_sold", detail: "supplies_materials_cogs", number: "5070" },
      { name: "Kitchen and dining supplies", type: "expense", detail: "supplies", number: "6160" },
      { name: "Delivery app fees", type: "expense", detail: "bank_charges", number: "6170" },
      { name: "Repairs and maintenance", type: "expense", detail: "repair_maintenance", number: "6180" },
      { name: "Tips owed to staff", type: "other_current_liability", detail: "other_current_liabilities", number: "2310" },
      { name: "Kitchen equipment", type: "fixed_asset", detail: "machinery_and_equipment", number: "1520" },
    ],
  },
  trades: {
    label: "Construction and trades",
    blurb: "Contract and change-order income, job materials, subcontractors, vehicles and tools.",
    accounts: [
      { name: "Contract income", type: "income", detail: "service_fee_income", number: "4160" },
      { name: "Change orders", type: "income", detail: "service_fee_income", number: "4170" },
      { name: "Job materials", type: "cost_of_goods_sold", detail: "supplies_materials_cogs", number: "5080" },
      { name: "Subcontractors", type: "cost_of_goods_sold", detail: "cost_of_labor_cos", number: "5090" },
      { name: "Equipment rental for jobs", type: "cost_of_goods_sold", detail: "equipment_rental_cos", number: "5100" },
      { name: "Permits and licences", type: "expense", detail: "taxes_paid", number: "6190" },
      { name: "Vehicle expenses", type: "expense", detail: "auto", number: "6200" },
      { name: "Tools and small equipment", type: "expense", detail: "supplies", number: "6210" },
      { name: "Customer deposits", type: "other_current_liability", detail: "other_current_liabilities", number: "2320" },
      { name: "Vehicles", type: "fixed_asset", detail: "vehicles", number: "1530" },
    ],
  },
  rentals: {
    label: "Rental property",
    blurb: "Rent and late fees, property costs, mortgage interest and tenant deposits.",
    accounts: [
      { name: "Rental income", type: "income", detail: "other_primary_income", number: "4180" },
      { name: "Late fees", type: "income", detail: "other_primary_income", number: "4190" },
      { name: "Property management fees", type: "expense", detail: "legal_professional_fees", number: "6220" },
      { name: "Repairs and maintenance", type: "expense", detail: "repair_maintenance", number: "6180" },
      { name: "Property taxes", type: "expense", detail: "taxes_paid", number: "6230" },
      { name: "Mortgage interest", type: "other_expense", detail: "other_miscellaneous_expense", number: "8000" },
      { name: "Tenant security deposits", type: "other_current_liability", detail: "other_current_liabilities", number: "2330" },
      { name: "Buildings", type: "fixed_asset", detail: "buildings", number: "1540" },
      { name: "Land", type: "fixed_asset", detail: "land", number: "1550" },
    ],
  },
  nonprofit: {
    label: "Nonprofit",
    blurb: "Donations, grants, program and event income, program and fundraising costs.",
    accounts: [
      { name: "Individual donations", type: "income", detail: "other_primary_income", number: "4200" },
      { name: "Grants", type: "income", detail: "other_primary_income", number: "4210" },
      { name: "Program service fees", type: "income", detail: "service_fee_income", number: "4220" },
      { name: "Event income", type: "income", detail: "other_primary_income", number: "4230" },
      { name: "Program expenses", type: "expense", detail: "other_miscellaneous_service_cost", number: "6240" },
      { name: "Fundraising costs", type: "expense", detail: "advertising_promotional", number: "6250" },
      { name: "Grants receivable", type: "other_current_asset", detail: "other_current_assets", number: "1360" },
    ],
  },
} as const satisfies Record<string, { label: string; blurb: string; accounts: readonly SeedAccount[] }>;

export type ChartKind = keyof typeof CHART_KINDS;
export const CHART_KIND_KEYS = Object.keys(CHART_KINDS) as ChartKind[];
