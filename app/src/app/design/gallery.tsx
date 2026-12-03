/**
 * Design-system gallery: every primitive in its states, rendered statically.
 * In the app this becomes the /design route (dev only). Overlays render as their panels
 * (DialogPanel, ComboboxPanel...) so one screenshot shows them all.
 * Every string here is written for this app. None comes from the original.
 */
import * as React from "react";
import { Bell, Building2, FileText, Home, Inbox, Landmark, LineChart, Plus, Receipt, Search, Settings, Users, X } from "lucide-react";
import {
  Amount, Banner, Button, Calendar, Card, Checkbox, ComboboxPanel, CreateMenuPanel, DatePicker, DialogPanel,
  DifferenceWidget, EmptyState, Field, FileDrop, FormShell, IconButton, Input, MoneyBar, MoneyInput, RowToggle,
  Select, SettingsSection, Sidebar, SidebarGroup, SidebarItem, Skeleton, SlideOverPanel, Stat, StatusPill, Stepper,
  Table, TBody, Td, TFoot, Th, THead, Tr, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, ToastCard, TopBar,
  menuItemStyles, popoverPanelStyles, BatchBar, fromISO,
} from "@/components/ui";
import type { Status } from "@/components/ui";

const noop = () => {};

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="border-t border-border py-8">
      <h2 className="mb-5 text-lg text-fg">{title}</h2>
      {children}
    </section>
  );
}
const Row = ({ children, label }: { children: React.ReactNode; label?: string }) => (
  <div className="mb-4 flex flex-wrap items-center gap-3">
    {label && <span className="w-28 text-xs text-muted">{label}</span>}
    {children}
  </div>
);

export function Gallery() {
  const statuses: Status[] = ["draft", "sent", "viewed", "partial", "overdue", "paid", "deposited", "voided", "pending", "accepted", "rejected", "for_review", "cleared", "reconciled", "excluded"];
  return (
    <div className="min-h-screen bg-bg font-sans text-fg">
      <div className="mx-auto max-w-content-max px-8 py-8">
        <h1 className="text-xl">Design system</h1>
        <p className="mt-1 text-sm text-muted">Placeholder palette. /replica-brand replaces the values in tokens.json; nothing here changes.</p>

        <Section id="colour" title="Colour roles">
          <div className="grid grid-cols-6 gap-3">
            {["bg", "surface", "surface-sunken", "border", "border-strong", "border-input", "fg", "muted", "accent", "accent-subtle", "danger", "danger-subtle", "success", "success-subtle", "warning", "warning-subtle", "seg-overdue", "seg-paid"].map((c) => (
              <div key={c} className="flex flex-col gap-1">
                <div className="h-12 rounded-md border border-border" style={{ background: `var(--color-${c})` }} />
                <span className="text-xs text-muted">{c}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section id="type" title="Type scale (Inter, tabular numbers)">
          <div className="flex flex-col gap-2">
            <p className="text-display">Display 40 · <span className="num">$128,450.00</span></p>
            <p className="text-xl">XL 28 · Difference <span className="num">$0.00</span></p>
            <p className="text-lg">LG 20 · Page and dialog titles</p>
            <p className="text-base">Base 16 · Long text and inputs on touch screens</p>
            <p className="text-sm">SM 14 · The app’s body: tables, forms, navigation <span className="num">1,204.50 · 98.10 · (12.00)</span></p>
            <p className="text-xs text-muted">XS 12 · Labels, help text, table headers</p>
          </div>
        </Section>

        <Section id="buttons" title="Button">
          <Row label="variants">
            <Button>Save and close</Button>
            <Button variant="secondary">Cancel</Button>
            <Button variant="ghost">Clear lines</Button>
            <Button variant="link">View register</Button>
            <Button variant="danger">Delete</Button>
          </Row>
          <Row label="sizes">
            <Button size="sm">Small 32</Button>
            <Button size="md">Medium 36</Button>
            <Button size="lg">Large 44</Button>
            <IconButton label="Settings" icon={<Settings />} variant="secondary" />
          </Row>
          <Row label="states">
            <Button className="ring-2 ring-focus ring-offset-2 ring-offset-bg">Focus visible</Button>
            <Button disabled>Disabled</Button>
            <Button loading>Saving</Button>
            <div className="inline-flex">
              <Button className="rounded-r-none">Save and send</Button>
              <Button aria-label="More save options" className="rounded-l-none border-l border-on-accent/30 px-2">▾</Button>
            </div>
          </Row>
        </Section>

        <Section id="inputs" title="Field, Input, Select, Textarea, MoneyInput, DatePicker">
          <div className="grid max-w-4xl grid-cols-3 gap-5">
            <Field label="Customer email" help="Invoices go here">
              <Input defaultValue="accounts@northwind.example" />
            </Field>
            <Field label="Invoice number" error="That number is already used" required>
              <Input defaultValue="1042" />
            </Field>
            <Field label="Disabled">
              <Input disabled defaultValue="Locked by closing date" />
            </Field>
            <Field label="Terms">
              <Select defaultValue="30">
                <option value="0">Due on receipt</option>
                <option value="30">Net 30</option>
              </Select>
            </Field>
            <Field label="Amount">
              <MoneyInput value={125050} onValueChange={noop} />
            </Field>
            <Field label="Invoice date">
              <DatePicker value="2026-12-02" onChange={noop} />
            </Field>
            <Field label="Note to customer" className="col-span-2">
              <Textarea defaultValue="Thanks for your business." />
            </Field>
            <Field label="Empty with placeholder">
              <Input placeholder="Search by name or number" />
            </Field>
          </div>
        </Section>

        <Section id="choice" title="Checkbox, Combobox, Calendar, Menus">
          <div className="flex flex-wrap items-start gap-8">
            <div className="flex flex-col gap-3">
              <Checkbox label="Billable" checked onCheckedChange={noop} />
              <Checkbox label="Taxable" checked={false} onCheckedChange={noop} />
              <Checkbox label="Select all (some)" checked="indeterminate" onCheckedChange={noop} />
              <Checkbox label="Disabled" disabled />
            </div>
            <div className={popoverPanelStyles + " w-72 p-1"}>
              <ComboboxPanel
                label="Customer"
                value="c2"
                onSelect={noop}
                onAddNew={noop}
                addNewLabel="Add customer"
                options={[
                  { value: "c1", label: "Birch & Pine Studio", hint: "$0.00" },
                  { value: "c2", label: "Northwind Supply", hint: "$2,310.00" },
                  { value: "c3", label: "Harbor Dental", hint: "$480.00" },
                ]}
              />
            </div>
            <div className={popoverPanelStyles}>
              <Calendar mode="single" selected={fromISO("2026-12-02")} defaultMonth={fromISO("2026-12-02")} />
            </div>
            <div className={popoverPanelStyles + " w-48 p-1"} role="menu" aria-label="More">
              <div role="menuitem" className={menuItemStyles}>Copy</div>
              <div role="menuitem" data-highlighted="" className={menuItemStyles}>Make recurring</div>
              <div role="menuitem" data-disabled="" className={menuItemStyles}>Send reminder</div>
              <div className="my-1 h-px bg-border" />
              <div role="menuitem" className={menuItemStyles + " text-danger"}>Void</div>
            </div>
          </div>
          <div className="mt-6 inline-block">
            <CreateMenuPanel
              columns={[
                { heading: "Customers", items: [{ label: "Invoice", href: "#" }, { label: "Receive payment", href: "#" }, { label: "Estimate", href: "#" }, { label: "Sales receipt", href: "#" }, { label: "Credit memo", href: "#" }] },
                { heading: "Vendors", items: [{ label: "Expense", href: "#" }, { label: "Bill", href: "#" }, { label: "Pay bills", href: "#" }, { label: "Check", href: "#" }, { label: "Vendor credit", href: "#" }] },
                { heading: "Other", items: [{ label: "Bank deposit", href: "#" }, { label: "Transfer", href: "#" }, { label: "Journal entry", href: "#" }, { label: "Statement", href: "#" }] },
              ]}
            />
          </div>
        </Section>

        <Section id="status" title="StatusPill (text + colour, never colour alone)">
          <Row>
            {statuses.map((s) => <StatusPill key={s} status={s} detail={s === "overdue" ? "12 days" : undefined} />)}
          </Row>
        </Section>

        <Section id="table" title="Table: sortable, selectable, expandable, compact, batch bar">
          <div className="mb-3">
            <BatchBar count={2} onClear={noop}>
              <Button size="sm" variant="secondary">Send</Button>
              <Button size="sm" variant="secondary">Print</Button>
            </BatchBar>
          </div>
          <Table>
            <THead>
              <tr>
                <Th className="w-10"><Checkbox aria-label="Select all" checked="indeterminate" /></Th>
                <Th sort="desc" onSort={noop}>Date</Th>
                <Th>No.</Th>
                <Th sort={false} onSort={noop}>Customer</Th>
                <Th>Status</Th>
                <Th numeric sort={false} onSort={noop}>Amount</Th>
                <Th numeric>Open balance</Th>
              </tr>
            </THead>
            <TBody>
              <Tr selected>
                <Td><Checkbox aria-label="Select invoice 1042" checked /></Td>
                <Td className="num">12/01/2026</Td><Td>1042</Td><Td>Northwind Supply</Td>
                <Td><StatusPill status="overdue" detail="12 days" /></Td>
                <Td numeric><Amount cents={231000} /></Td><Td numeric><Amount cents={231000} /></Td>
              </Tr>
              <Tr selected>
                <Td><Checkbox aria-label="Select invoice 1041" checked /></Td>
                <Td className="num">11/28/2026</Td><Td>1041</Td><Td>Harbor Dental</Td>
                <Td><StatusPill status="partial" /></Td>
                <Td numeric><Amount cents={96000} /></Td><Td numeric><Amount cents={48000} /></Td>
              </Tr>
              <Tr>
                <Td><Checkbox aria-label="Select credit memo 1040" /></Td>
                <Td className="num">11/20/2026</Td><Td>1040</Td><Td>Birch &amp; Pine Studio</Td>
                <Td><StatusPill status="paid" /></Td>
                <Td numeric><Amount cents={-12000} /></Td><Td numeric><Amount cents={0} tone="muted" /></Td>
              </Tr>
            </TBody>
            <TFoot>
              <tr><Td colSpan={5}>Total</Td><Td numeric><Amount cents={315000} /></Td><Td numeric><Amount cents={279000} /></Td></tr>
            </TFoot>
          </Table>
          <div className="mt-6 grid grid-cols-2 gap-6">
            <div>
              <p className="mb-2 text-xs text-muted">Report rows (compact, expandable)</p>
              <Table density="compact">
                <TBody>
                  <Tr><Td><span className="flex items-center gap-1"><RowToggle expanded label="Income" onToggle={noop} /> <strong>Income</strong></span></Td><Td numeric /></Tr>
                  <Tr><Td className="pl-12">Consulting</Td><Td numeric><a href="#" className="text-accent hover:underline"><Amount cents={1845000} className="text-accent" /></a></Td></Tr>
                  <Tr><Td className="pl-12">Product sales</Td><Td numeric><Amount cents={412575} /></Td></Tr>
                  <Tr><Td className="pl-8 font-semibold">Total income</Td><Td numeric className="font-semibold"><Amount cents={2257575} /></Td></Tr>
                  <Tr><Td><span className="flex items-center gap-1"><RowToggle expanded={false} label="Expenses" onToggle={noop} /> <strong>Expenses</strong></span></Td><Td numeric className="font-semibold"><Amount cents={980212} /></Td></Tr>
                </TBody>
              </Table>
            </div>
            <div aria-busy className="flex flex-col gap-2">
              <p className="mb-2 text-xs text-muted">Loading (skeleton)</p>
              {[0, 1, 2, 3].map((i) => <div key={i} className="flex gap-3"><Skeleton className="h-5 w-24" /><Skeleton className="h-5 flex-1" /><Skeleton className="h-5 w-20" /></div>)}
            </div>
          </div>
        </Section>

        <Section id="tabs" title="Tabs">
          <Tabs defaultValue="review">
            <TabsList>
              <TabsTrigger value="review" count={18}>To review</TabsTrigger>
              <TabsTrigger value="done" count={240}>Categorized</TabsTrigger>
              <TabsTrigger value="excluded">Excluded</TabsTrigger>
            </TabsList>
            <TabsContent value="review"><p className="text-sm text-muted">Panel content</p></TabsContent>
          </Tabs>
        </Section>

        <Section id="feedback" title="Banner, Toast">
          <div className="flex max-w-3xl flex-col gap-3">
            <Banner tone="warning" title="This date is in a closed period" action={<Button size="sm" variant="secondary">Enter password</Button>}>
              The books are closed through 11/30/2026. Saving needs the closing password.
            </Banner>
            <Banner tone="danger" title="Bank connection needs attention">Sign in to your bank again to keep transactions coming in.</Banner>
            <Banner tone="info" title="This invoice was voided on 12/01/2026" onDismiss={noop} />
            <Banner tone="success" title="Reconciled through 11/30/2026" />
          </div>
          <div className="mt-4 flex gap-4">
            <ToastCard tone="success" title="Invoice 1043 saved and sent" description="Emailed to accounts@northwind.example" />
            <ToastCard tone="info" title="12 transactions categorized" action={<button className="font-semibold text-accent">Undo</button>} />
          </div>
        </Section>

        <Section id="data" title="Card, Stat, MoneyBar, DifferenceWidget, Stepper">
          <div className="mb-6"><Stepper steps={["Business", "Books", "Bank", "Done"]} current={2} /></div>
          <MoneyBar
            active="overdue"
            segments={[
              { key: "estimate", label: "estimates", count: 3, cents: 540000 },
              { key: "unbilled", label: "unbilled", count: 2, cents: 120000 },
              { key: "overdue", label: "overdue", count: 4, cents: 680050 },
              { key: "open", label: "open invoices", count: 9, cents: 1210000 },
              { key: "paid", label: "paid last 30 days", count: 14, cents: 2380000 },
            ]}
          />
          <div className="mt-6 grid grid-cols-3 gap-4">
            <Card title="Checking ··4821" action={<StatusPill status="for_review" detail="18" />}>
              <Stat label="Bank balance" cents={4825012} hint="Updated 2 hours ago" />
              <div className="mt-3"><Stat label="In your books" cents={4790012} /></div>
            </Card>
            <Card title="Profit this month"><Stat label="Net income" cents={1277363} size="lg" hint={<span className="text-success">Up 8% on last month</span>} /></Card>
            <Card title="Loading" className="flex flex-col gap-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-8 w-40" /></Card>
          </div>
          <div className="mt-6 flex flex-col gap-4">
            <DifferenceWidget statementCents={4825012} clearedCents={4801512} />
            <DifferenceWidget statementCents={4825012} clearedCents={4825012} />
          </div>
        </Section>

        <Section id="empty" title="EmptyState, FileDrop">
          <div className="grid grid-cols-2 gap-6">
            <EmptyState icon={<Inbox />} title="Nothing to review" body="New bank transactions show up here. Connect a bank or upload a statement file." action={<Button>Upload a file</Button>} />
            <div className="flex flex-col gap-4">
              <FileDrop onFiles={noop} accept=".csv,.qfx,.ofx" hint="CSV, QFX or OFX, up to 25 MB" />
              <FileDrop onFiles={noop} label="Drop a receipt" error="Larger than 25 MB" />
            </div>
          </div>
        </Section>

        <Section id="overlays" title="Dialog, Confirm, Slide-over (panels)">
          <div className="flex flex-wrap items-start gap-6 rounded-lg bg-overlay p-6">
            <DialogPanel
              title="New rule"
              description="Applies to money out of every bank account"
              closeSlot={<IconButton label="Close" icon={<X />} />}
              footer={<><Button variant="secondary">Cancel</Button><Button>Save rule</Button></>}
            >
              <div className="grid grid-cols-2 gap-4">
                <Field label="Rule name"><Input defaultValue="Coffee shops" /></Field>
                <Field label="Category"><Select><option>Meals</option></Select></Field>
              </div>
            </DialogPanel>
            <DialogPanel
              size="sm"
              title="Void invoice 1042?"
              footer={<><Button variant="secondary" className="ring-2 ring-focus ring-offset-2 ring-offset-bg">Cancel</Button><Button variant="danger">Void</Button></>}
            >
              <p className="text-muted">The invoice stays on record with a zero balance. Its amounts come off your reports.</p>
            </DialogPanel>
            <div className="h-[420px]">
              <SlideOverPanel
                title="New customer"
                closeSlot={<IconButton label="Close" icon={<X />} />}
                footer={<><Button variant="secondary">Cancel</Button><Button>Save</Button></>}
              >
                <div className="flex flex-col gap-4">
                  <Field label="Display name" required><Input defaultValue="Harbor Dental" /></Field>
                  <Field label="Email"><Input placeholder="name@company.com" /></Field>
                  <Field label="Terms"><Select><option>Net 30</option></Select></Field>
                </div>
              </SlideOverPanel>
            </div>
          </div>
        </Section>

        <Section id="shell" title="App shell, FormShell, SettingsSection">
          <div className="overflow-hidden rounded-lg border border-border">
            <TopBar
              left={<><Building2 aria-hidden className="size-5 text-accent" /><span className="text-sm font-semibold">Your Company</span><Button size="sm"><Plus aria-hidden className="size-4" />New</Button></>}
              center={<div className="w-96"><Input placeholder="Search transactions, contacts, amounts" aria-label="Search" /></div>}
              right={<><IconButton label="Notifications" icon={<Bell />} /><IconButton label="Settings" icon={<Settings />} /></>}
            />
            <div className="flex h-[420px]">
              <Sidebar>
                <SidebarItem href="#" icon={<Home />} label="Home" />
                <SidebarGroup label="Money">
                  <SidebarItem href="#" icon={<Landmark />} label="Banking" active badge={18} />
                  <SidebarItem href="#" icon={<Receipt />} label="Sales" />
                  <SidebarItem href="#" icon={<FileText />} label="Expenses" />
                </SidebarGroup>
                <SidebarGroup label="Books">
                  <SidebarItem href="#" icon={<LineChart />} label="Reports" />
                  <SidebarItem href="#" icon={<Users />} label="Contacts" />
                </SidebarGroup>
              </Sidebar>
              <Sidebar collapsed label="Collapsed example">
                <SidebarItem href="#" icon={<Home />} label="Home" />
                <SidebarItem href="#" icon={<Landmark />} label="Banking" active />
                <SidebarItem href="#" icon={<Search />} label="Search" />
              </Sidebar>
              <div className="flex-1">
                <FormShell
                  title="Invoice"
                  meta="No. 1043"
                  balance={<><span className="text-xs text-muted">Balance due</span><div className="num text-xl font-bold">$2,310.00</div></>}
                  banner={<Banner tone="warning" title="Dated in a closed period" />}
                  footerLeft={<><Button variant="secondary">Cancel</Button><Button variant="ghost">Make recurring</Button></>}
                  footerRight={<><Button variant="secondary">Save</Button><Button>Save and send</Button></>}
                >
                  <div className="grid max-w-2xl grid-cols-3 gap-4">
                    <Field label="Customer"><Input defaultValue="Northwind Supply" /></Field>
                    <Field label="Invoice date"><DatePicker value="2026-12-02" onChange={noop} /></Field>
                    <Field label="Due date"><DatePicker value="2027-01-01" onChange={noop} /></Field>
                  </div>
                </FormShell>
              </div>
            </div>
          </div>
          <div className="mt-6 max-w-4xl">
            <SettingsSection title="Accounting method" editing={false} onEdit={noop} read={<span>Accrual</span>} edit={null} />
            <SettingsSection
              title="Close the books"
              editing
              onEdit={noop}
              read={null}
              edit={
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="Closing date"><DatePicker value="2026-11-30" onChange={noop} /></Field>
                    <Field label="Password" help="Needed to change anything on or before this date"><Input type="password" defaultValue="secret" /></Field>
                  </div>
                  <div className="flex gap-2"><Button variant="secondary">Cancel</Button><Button>Save</Button></div>
                </div>
              }
            />
          </div>
        </Section>
      </div>
    </div>
  );
}

export default Gallery;
