# Components: design system for the bookkeeping clone

Source: the component list in `../recon.md` (with screen IDs), plus the states it should have had.
Built in `primitives/` (React + Radix + cmdk + react-day-picker, Tailwind token utilities only, no raw hex).
Gallery: `gallery/Gallery.tsx` → `gallery/preview.html` / `gallery/primitives.png`. In the app it becomes the dev-only `/design` route.

## Files and commands

| file | what |
| --- | --- |
| `tokens.json` | the only place values live. Role names are fixed; /replica-brand changes values |
| `tokens.css` | generated: `--ds-*` custom properties |
| `tailwind-theme.css` | generated: Tailwind v4 `@theme inline` mapping (`bg-surface`, `text-muted`, `h-control-md`, ...). Tailwind's default palette is removed, so `bg-blue-500` renders nothing |
| `build_tokens.py` | regenerates both CSS files. `--check` fails CI when they're stale |
| `contrast.py` | WCAG check of every pair in `tokens.json` (exit 1 on any AA failure) |
| `primitives/*.tsx` | the components. Copy to `components/ui/` in the app |
| `gallery/render.mjs` | renders the gallery to static HTML, compiles Tailwind, screenshots with Edge/Chrome headless |

```bash
python contrast.py tokens.json && python build_tokens.py     # after any token change
node gallery/render.mjs <path/to/node_modules> "<path to msedge.exe or chrome.exe>"
```

App wiring (`app/globals.css`):

```css
@import "tailwindcss";
@import "../design/tokens.css";
@import "../design/tailwind-theme.css";
```

Dependencies: `@radix-ui/react-{dialog,tabs,checkbox,popover,dropdown-menu,tooltip,toast,slot}`, `cmdk`, `react-day-picker`, `lucide-react` (ISC icons), `clsx`, `tailwind-merge`, `class-variance-authority`, `@fontsource-variable/inter` (SIL OFL).

## What was taken from the original, and what wasn't

- **Taken (the system):** roles and patterns.
  - a top bar with a global create menu;
  - a left nav;
  - full-screen transaction forms with a sticky action footer;
  - a money bar that filters lists;
  - status pills;
  - a reconcile difference readout;
  - slide-over contact forms;
  - expandable report rows.
- **Not taken:** the green brand colour (placeholder indigo until /replica-brand), the licensed font (Inter instead), icons (Lucide), illustrations (none: empty states use an icon in a circle), and every label and empty-state line (written fresh).
- **Not measured:** recon was public-sources only, so there were no screenshots to measure. Sizes come from dense-data UI conventions (14 px body, 36 px controls, 44 px rows, 4 px grid). If you later add reference screenshots to `../screens/`, compare layouts with /replica-diff. Don't adjust the values to match pixel-for-pixel.

## Global rules

- **Focus:** every interactive element shows a 2 px `focus` ring, offset 2 px (`focusRing` in `cn.ts`). Never `outline: none` without it.
- **Amounts:** always `<Amount>` or the `num` class (tabular numerals), right-aligned in tables. Negatives use accounting parentheses `($12.00)`, not red alone. Money is integer cents end to end (`MoneyInput` emits cents).
- **Dates:** accounting dates are `"YYYY-MM-DD"` strings, never `Date` objects in state (matches `date` columns in `schema.sql`). Display MM/DD/YYYY. Typing is the fast path and the calendar is the fallback.
- **Colour is never the only signal:** pills have text, the money bar has labels, errors have text, and the difference widget says "Balanced".
- **Touch:** `control-lg` (44 px) for primary actions on mobile and any touch layout.
- **Copy:** sentence case. Buttons say what they do ("Save and send", "Void"), never "OK".
- **Motion:** 120 ms for hovers and colours, 200 ms for popovers and drawers. Respect `prefers-reduced-motion` (no slide, fade only).

---

## Primitives (built)

```
Button                                                   primitives/button.tsx
  variants  primary, secondary, ghost, link, danger
  sizes     sm 32px, md 36px (default), lg 44px, icon 36px square
  states    default, hover, active, focus-visible (2px focus ring), disabled (50% opacity, not-allowed), loading (spinner + label kept)
  tokens    primary: bg accent / hover accent-hover / text on-accent; secondary: border border-strong, bg bg, hover surface;
            danger: bg danger / text on-danger; radius md; font sm/600
  a11y      real <button type="button"> by default; loading sets aria-busy and disables; asChild renders a link with the same look
  used on   all
IconButton  required `label` → aria-label + title; 16px icon; ghost by default.  used on S02, top bar, table row actions
SplitButton main action + chevron menu trigger ("More save options"); the two halves share a 1px divider in on-accent/30.
            used on S21, S23-S26, S30, S32 ("Save and send ▾", "Save and close ▾")
```

```
Field (label + control + help/error)                     primitives/field.tsx
  parts     label (xs, muted, * for required), control, help (xs muted) or error (xs danger, replaces help)
  a11y      label htmlFor the control; control gets aria-describedby = error + help ids and aria-invalid when error
  used on   every form
Input / Textarea / Select (native)
  size      36px high (Textarea 3 rows), radius sm, px 12, text sm
  states    default (border-input), hover, focus (focus border + ring), invalid (danger border + 1px ring), disabled (surface bg,
            disabled text), read-only (surface bg), placeholder (muted)
  rule      native <select> for short fixed lists (terms, account type, detail type). Anything searchable → Combobox
  used on   S01, S14, S18, S20, S21-S37, S43, S45, S47
MoneyInput                                               primitives/money.tsx
  value     integer cents | null; parses "1,234.50", "$1234.5", "(12.00)", "-12"; formats on blur; raw on focus
  look      right-aligned, tabular; never type=number (scroll-wheel changes values, commas rejected)
  options   allowNegative (journal entries via debit/credit columns don't need it)
  used on   line tables, S10 ending balance, S24 amount received, S31, S35, S36
Amount      read-only formatted cents; tones default, muted, danger, success; accounting parentheses
```

```
Checkbox                                                 primitives/checkbox.tsx
  states    unchecked, checked, indeterminate (select-all with some rows), disabled, focus
  tokens    border border-input; checked bg accent + on-accent tick; radius sm; 16px box
  a11y      Radix: role=checkbox, Space toggles, aria-checked="mixed" for indeterminate; visible or sr-only label required
  used on   S05 rows, S11 cleared ticks, S16/S27 batch select, S21 taxable/billable, S24/S31 apply checklists
```

```
Combobox (with inline add)                               primitives/combobox.tsx
  parts     trigger (looks like Input, chevron), popover panel: search input, optional "+ Add <thing>: “typed”" row,
            grouped options with right-aligned hint (balance, account type), check on the selected one, empty text
  states    closed, open, typing/filtered, no results, selected, invalid, disabled
  a11y      cmdk: role=combobox/listbox/option, arrow keys + Enter, aria-activedescendant, type-to-filter; Esc closes and
            returns focus to the trigger (Radix popover)
  note      in a static render (gallery screenshot) "No matches" shows above the options: cmdk counts matches in an
            effect. Checked in the browser: it doesn't show when the panel runs client-side
  used on   customer/vendor/payee, account/category, item, class, location, tax code: S21-S37, S05 row editor, S08
```

```
DatePicker / Calendar                                    primitives/date-picker.tsx
  value     "YYYY-MM-DD" | null; accepts 1/5/2026, 01/05/26, 2026-01-05; invalid text marks aria-invalid and keeps the old value
  parts     text input (tabular) + calendar button (aria-label "Open calendar") → popover Calendar (react-day-picker)
  states    empty, filled, typing, invalid, disabled, open; today bold accent; selected accent fill; outside-month disabled colour
  a11y      calendar grid keyboard: arrows, PageUp/Down months, Home/End week; autoFocus on open
  used on   every transaction date and due date, S10 statement date, S38 schedule, S40 range (two pickers + presets Select)
DateRangePresets  native Select of presets (This month, Last month, This quarter, This fiscal year, Last fiscal year,
            Custom) + two DatePickers shown when Custom. Fiscal presets read companies.fiscal_year_start_month.  used on S02, S40
```

```
Table parts                                              primitives/table.tsx
  parts     Table (density default 44px rows | compact 36px), THead (sticky, surface-sunken), Th (xs uppercase muted;
            numeric right; optional sort button), Tr (hover surface; selected accent-subtle), Td (numeric = tabular, right,
            no wrap), TFoot (2px border-strong top, semibold), RowToggle, BatchBar
  states    loading (Skeleton rows, aria-busy on the region), empty (EmptyState in a full-width cell), filled, row selected,
            row expanded, sorted asc/desc
  a11y      Th scope=col and aria-sort; RowToggle aria-expanded + "Expand/Collapse <row>"; row checkboxes labelled by
            document ("Select invoice 1042"); BatchBar count is aria-live
  logic     sorting/selection/expansion state lives in TanStack Table in the screen; these parts only render
  used on   S05, S13, S15, S16, S19, S27, S28, S31, S38, S40, S41, S46, S52
```

```
StatusPill                                               primitives/status-pill.tsx
  statuses  draft, sent, viewed, open, pending, partial ("Partly paid"), overdue (+ "· 12 days"), paid, deposited,
            accepted, rejected, closed, voided, filed, for_review ("To review"), cleared, reconciled, excluded
  tones     neutral (neutral-subtle/muted), info, success, warning, danger: all text-on-subtle pairs ≥ 5:1
  shape     24px high, pill radius, dot + text, xs
  used on   S21 header, S23, S27, S16/S17 rows, S41, S05, S12
```

```
Tabs                                                     primitives/tabs.tsx
  look      underline; active = 2px accent border + fg text; optional count bubble
  a11y      Radix: role=tablist/tab/tabpanel, arrows move, Home/End, automatic activation
  used on   S05 (To review / Categorized / Excluded), S11, S17, S39, S43
```

```
Dialog / ConfirmDialog / SlideOver                       primitives/dialog.tsx
  Dialog      sizes sm 400, md 560, lg 800; title lg, optional description; body; footer right-aligned (secondary, primary)
  Confirm     role=alertdialog; destructive variant focuses Cancel first so Enter doesn't destroy;
              used for void, delete, finish reconciliation with a difference, edit a reconciled transaction, leave with unsaved changes
  SlideOver   right drawer 480px, header 64px, scrolling body, footer
  states      open, closed, dirty-close confirm (the screen intercepts onOpenChange when the form is dirty)
  a11y        Radix: focus trapped and returned to the trigger, Esc closes, aria-modal, labelled by title, described by description
  used on     Dialog S08, S45, S50, email preview S21/S23/S55; SlideOver S18, S40 customize; Confirm everywhere destructive
```

```
DropdownMenu / CreateMenuPanel                           primitives/menu.tsx
  DropdownMenu  items 32px, highlighted surface-sunken, destructive item danger text, separators, section labels
                a11y Radix role=menu, arrows, typeahead, Esc returns focus.  used on: row actions, footer "More", SplitButton
  CreateMenuPanel ("+ New", S03): columns of headed link lists in a popover. Deliberately links in a <nav>, not role=menu:
                ~20 grouped destinations read better as navigation.  used on: top bar, every page
```

```
Banner                                                   primitives/feedback.tsx
  tones     info, success, warning, danger: tinted bg, 30% border, icon, bold title, fg body, optional action and dismiss
  a11y      warning/danger role=alert (announced), info/success role=status
  used on   closed period (form shell), voided transaction, bank connection broken (S05), reconciled-edit warning, import errors
Toast / Toaster
  look      360px card, bg + border + pop shadow, icon by tone, title + description, optional Undo
  timing    5s, or 8s with Undo; pauses on hover and focus; F8 focuses the region; swipe right to dismiss
  a11y      Radix toast: polite live region (danger = assertive/foreground)
  used on   after every save, send, categorize ("12 categorized · Undo"), import
```

```
Card / Stat / DifferenceWidget / MoneyBar / EmptyState / Skeleton / Stepper    primitives/data-display.tsx
  Card        lg radius, border, card shadow, p 20; optional header title + action.  used on S02 widgets, S05 account cards, S49
  Stat        xs muted label + lg/xl bold tabular amount + optional hint.  used on S02, S05, S11, S17, S56
  DifferenceWidget  statement − cleared = difference; the difference is xl, turns success with "Balanced: ready to finish"
              at zero; aria-live polite so screen-reader users hear it change.  used on S11
  MoneyBar    segments sized by amount (min 12%), each a toggle button: amount (base bold) + "N label" + 8px colour bar;
              aria-pressed shows the active filter; click again clears.  colours seg-* (all ≥ 3:1 on bg).  used on S16, S28, S02
  EmptyState  dashed border-strong box, icon in a sunken circle, title, one line, one primary action. Every list gets
              one, written for its screen (no shared generic text).  used on S05, S09, S16, S19, S27, S28, S38, S49, S52
  Skeleton    sunken pulse blocks, aria-hidden; the container carries aria-busy.  used on every async region
  Stepper     numbered circles: done (accent fill ✓), current (accent ring, aria-current=step), todo (border-strong);
              sr-only "(done)/(not started)".  used on S01, S06, S07, S47
```

```
FileDrop                                                 primitives/file-drop.tsx
  states    idle, drag-over (accent border + accent-subtle), focus (ring), error (danger border + message), uploading
            (the screen shows a progress row below), done
  rules     validates `accept` and size before upload; 25 MB default = attachments.size_bytes cap in schema.sql
  a11y      it IS a file input (sr-only) inside a label: Tab focuses it, Enter/Space opens the picker
  used on   S07 (.csv,.qfx,.ofx), S09 receipts (image/*,application/pdf), S47 imports, S44 logo, S52, form attachments
```

```
Tooltip                                                  primitives/tooltip.tsx
  look      fg bg, bg text, xs, sm radius, 300ms delay
  rule      supplementary only (account detail-type help, truncated text). Never the only label of a control
  used on   collapsed sidebar, S14 detail type help, truncated table cells
```

```
TopBar / Sidebar / SidebarGroup / SidebarItem            primitives/shell.tsx
  TopBar      56px, bg, bottom border; left: company + "+ New"; centre: global search (S04); right: help, notifications, settings, profile
  Sidebar     232px (collapsed 64px), nav-bg; groups with xs uppercase labels; items 36px, icon + label + optional count badge;
              active = nav-active bg + accent text + aria-current=page; collapsed hides labels to sr-only (tooltip adds sighted label)
  responsive  < lg: sidebar becomes an off-canvas drawer (SlideOver from the left) opened by a menu IconButton
  used on     all web screens
FormShell   full-screen transaction form: 64px header (title lg, number muted, right: balance due xl), banner slot, scrolling
            body on surface, 64px sticky footer (left: Cancel, Make recurring, More; right: Save, primary SplitButton)
            states: new, editing (dirty → leave confirm), saved, voided (info banner, fields read-only), closed period
            (warning banner + password action), reconciled (warning on save).  used on S21, S23-S26, S30, S32-S37, S53, S54
SettingsSection  200px heading column, read view + "Edit <section>" link, or edit view with Cancel/Save; one section open
            at a time (the page owns which).  used on S43, S44
```

---

## Composites (spec only, built in /replica-build from the primitives)

```
LineItemTable (S21, S23-S26, S30, S32-S35)
  columns   drag handle, #, item/category (Combobox), description (Input), qty (MoneyInput-style numeric, 4 dp),
            rate (4 dp cents), amount (MoneyInput, computed = qty × rate, editable), tax (Checkbox or tax-code Combobox),
            class (Combobox, when enabled), billable + customer (bills/expenses), delete IconButton
  behaviour always one empty row at the bottom (typing in it adds a row); Enter moves down, Tab across; drag or
            Alt+↑/↓ reorders; "Add lines" adds 4; "Clear all lines" confirms; subtotal line kind
  states    empty, editing row (inputs visible), resting row (text with hover affordance), invalid row (danger left border +
            message), read-only (voided/closed)
  journal   variant with Debit and Credit columns + live totals row; an imbalance shows in danger text
  a11y      a real <table> with inputs, row headers by line number, "Delete line 3" labels; totals announced politely
```

```
ReportTable (S40, S61)
  rows      tree: section (bold, RowToggle) → accounts (indent 16px per level) → total rows (semibold, top border)
  cells     tabular right-aligned; drill-down amounts are links (accent) to the filtered transaction list
  columns   total or by period/class/customer; compare columns add $ change and % change
  header    report name, company, basis, date range (print header). Sticky first column when horizontally scrolled
  states    loading (skeleton rows), no data ("No activity in this period"), filled, collapsed groups
  print/PDF same component, print CSS: no nav, black text, page breaks between sections
```

```
AccountCardCarousel (S05)
  cards     Card per bank/card account: name + mask, bank balance (with updated time), book balance, to-review count,
            status (connected, updating, needs attention → danger dot + Reconnect action)
  behaviour horizontal scroll with snap; prev/next IconButtons; the selected card has an accent border and filters the table
  a11y      radio-group semantics (one selected) with arrow keys
```

```
BankFeedRow editor (S05)
  resting   date, description, payee, category or "N matches found" (accent), amount (spent / received columns), action
            button ("Add" | "Match" | "Confirm")
  expanded  tabs Categorize / Find match / Record as transfer; Combobox payee + category, split lines, memo, rule
            suggestion chip, "Create rule from this"
  states    suggested by rule (chip shows rule name), match found, needs category, error saving
```

```
EmailPreviewDialog (S21, S23, S55): Dialog lg; left: To/Cc (chips input), Subject, Body (Textarea); right: PDF preview
            image; footer Cancel / Send. States: sending, sent (toast), bounced earlier (warning banner on the address)
ChartWidget (S02, S56): run the dataviz skill when building; categorical colours from a validated palette derived from
            tokens (not the seg-* colours, which mean status). Empty and loading states required; every chart has a
            table/summary text alternative
```

## Mobile (phase 3, Expo; same tokens through a generated `tokens.ts`)

```
BottomTabBar + FAB    tabs Home, Transactions, Receipts, Mileage, More; centre FAB opens create sheet (Invoice, Expense,
                      Receipt). 44px+ targets, labels always visible, safe-area aware
SwipeCard (S58, S60)  swipe right = business / accept suggestion (success), left = personal / exclude (neutral); buttons
                      duplicate both actions for users who can't swipe (accessibilityActions)
CameraCapture (S57)   full-screen camera, document edge guide, shutter 64px, flash toggle, gallery import; then a review sheet
                      with extracted fields (MoneyInput, DatePicker, payee Combobox) and match suggestion
```

## Contrast report (`python contrast.py tokens.json`)

33 pairs, **0 failing AA**. Lowest values:
- text: `text-muted` on `surface-sunken` 5.41:1;
- UI parts: `seg-open` 3.06:1 and `border-input` on `surface` 3.52:1.

Re-run after /replica-brand changes the palette, which is where contrast usually breaks.

## Verified

- `build_tokens.py` regenerates the CSS, and `--check` reports it as current.
- Strict TypeScript: primitives + gallery type-check with no errors (React 19 types).
- Gallery rendered to static HTML, compiled with Tailwind 4.3 against the tokens, and screenshotted headless (`gallery/primitives.png`).
- The combobox was rendered client-side in Edge and shows its options without the empty text.

## Not built

The composites above, the mobile components, and any interaction tests. Keyboard and screen-reader behaviour comes from Radix, cmdk and react-day-picker; check it again with Playwright and axe in /replica-test.
