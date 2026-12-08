/** what each kind of transaction is called on screen, in lists and in the audit log */
export const TYPE_LABEL: Record<string, string> = {
  invoice: "Invoice", payment: "Payment", sales_receipt: "Sales receipt", credit_memo: "Credit memo", estimate: "Estimate",
  deposit: "Deposit", journal_entry: "Journal entry", transfer: "Transfer", refund_receipt: "Refund",
  inventory_adjustment: "Inventory adjustment",
  bill: "Bill", bill_payment: "Bill payment", expense: "Expense", check: "Check", cc_charge: "Card charge", cc_credit: "Card credit", vendor_credit: "Vendor credit", purchase_order: "Purchase order",
};

/** where each kind of transaction is shown */
const PATHS: Record<string, string> = {
  invoice: "/sales/invoices", payment: "/sales/payments", sales_receipt: "/sales/receipts", credit_memo: "/sales/credit-memos",
  deposit: "/sales/deposits", refund_receipt: "/sales/refunds", journal_entry: "/accounting/journal-entries", transfer: "/accounting/transfers",
  bill: "/expenses/bills", bill_payment: "/expenses/bill-payments", expense: "/expenses/expenses", check: "/expenses/expenses", cc_charge: "/expenses/expenses", cc_credit: "/expenses/expenses",
  vendor_credit: "/expenses/vendor-credits", purchase_order: "/expenses/purchase-orders",
};
export const txnHref = (type: string, id: string) => (PATHS[type] ? `${PATHS[type]}/${id}` : "/sales");
