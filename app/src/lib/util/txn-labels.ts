/** what each kind of transaction is called on screen, in lists and in the audit log */
export const TYPE_LABEL: Record<string, string> = {
  invoice: "Invoice", payment: "Payment", sales_receipt: "Sales receipt", credit_memo: "Credit memo", estimate: "Estimate",
  deposit: "Deposit", journal_entry: "Journal entry", transfer: "Transfer",
  bill: "Bill", bill_payment: "Bill payment", expense: "Expense", check: "Check", cc_charge: "Card charge", cc_credit: "Card credit", vendor_credit: "Vendor credit",
};
