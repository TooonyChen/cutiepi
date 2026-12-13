// The documents the subtask cases put in the workspace: 24 invoices and credit notes of 2025
// and 18 contracts, as plain text a real model can read. The amounts are written in different
// ways and the renewal terms sit in the body text, so each folder has to be read in full; the
// two folders do not depend on each other. What the scripted subtasks report is computed from
// these same documents, so a parent that checks a file finds it agrees.

/** One invoice or credit note: its number, what it was for, and its line items in yuan (a credit note's are negative). */
const INVOICES: ReadonlyArray<{ vendor: string; what: string; lines: number[]; style: number }> = [
	{ vendor: "Lanting Office Supplies", what: "paper and toner", lines: [420, 380], style: 0 },
	{ vendor: "Shanghai Telecom", what: "fibre line, January", lines: [599], style: 1 },
	{ vendor: "Gu Bao Catering", what: "team lunch", lines: [860, 140], style: 2 },
	{ vendor: "Lanting Office Supplies", what: "two office chairs", lines: [1200, 1200], style: 0 },
	{ vendor: "Shanghai Telecom", what: "fibre line, February", lines: [599], style: 1 },
	{ vendor: "Northwind Software", what: "design tool licences", lines: [3600], style: 2 },
	{ vendor: "Lanting Office Supplies", what: "credit for one returned chair (against invoice-004)", lines: [-1200], style: 3 },
	{ vendor: "Huang Accounting", what: "Q1 bookkeeping", lines: [2500], style: 0 },
	{ vendor: "City Courier", what: "deliveries, March", lines: [180, 95, 240], style: 1 },
	{ vendor: "Northwind Software", what: "cloud storage, first half", lines: [1800], style: 2 },
	{ vendor: "Gu Bao Catering", what: "client dinner", lines: [1680], style: 0 },
	{ vendor: "Huang Accounting", what: "Q2 bookkeeping", lines: [2500], style: 1 },
	{ vendor: "Bright Cleaning", what: "office cleaning, April to June", lines: [1500, 300], style: 2 },
	{ vendor: "City Courier", what: "deliveries, June", lines: [210, 130], style: 0 },
	{ vendor: "Lanting Office Supplies", what: "whiteboard and markers", lines: [560, 88], style: 1 },
	{ vendor: "Shanghai Telecom", what: "fibre line, June to August", lines: [1797], style: 2 },
	{ vendor: "Swift Movers", what: "office move to the new floor", lines: [6800, 2200, 800], style: 0 },
	{ vendor: "Huang Accounting", what: "Q3 bookkeeping", lines: [2500], style: 1 },
	{ vendor: "Swift Movers", what: "credit for a late delivery on the move (against invoice-017)", lines: [-500], style: 3 },
	{ vendor: "Northwind Software", what: "cloud storage, second half", lines: [1800], style: 2 },
	{ vendor: "Bright Cleaning", what: "office cleaning, July to December", lines: [3600], style: 0 },
	{ vendor: "Gu Bao Catering", what: "year-end party", lines: [3900, 600], style: 1 },
	{ vendor: "Huang Accounting", what: "Q4 bookkeeping and the annual return", lines: [2500, 1500], style: 2 },
	{ vendor: "City Courier", what: "deliveries, October to December", lines: [312, 299], style: 0 },
];

const sum = (lines: readonly number[]) => lines.reduce((total, line) => total + line, 0);

/** The net total of the documents above. */
export const INVOICE_TOTAL = INVOICES.reduce((total, invoice) => total + sum(invoice.lines), 0);

const yuan = (n: number) => n.toLocaleString("en-US");

const TERMS =
	"Payment terms: 30 days from the date of this document by bank transfer to the account named on our letterhead. Please quote the document number with your payment. Late payments may incur interest at the statutory rate. Goods remain our property until paid in full. Questions about this document go to accounts@ followed by our company domain; we answer within two working days. Thank you for your business.";

function invoiceText(n: number): string {
	const invoice = INVOICES[n - 1] as (typeof INVOICES)[number];
	const id = `invoice-${String(n).padStart(3, "0")}`;
	const total = sum(invoice.lines);
	const month = String(Math.min(12, Math.ceil((n * 12) / INVOICES.length))).padStart(2, "0");
	const items = invoice.lines.map((line, i) => `  ${i + 1}. ${invoice.what}${invoice.lines.length > 1 ? ` (part ${i + 1})` : ""}: ${yuan(line)}.00`).join("\n");
	const totalLine = [`Amount due: ${yuan(total)}.00 CNY`, `Total (incl. VAT): RMB ${yuan(total)}`, `Grand total: ¥${yuan(total)}`, `Amount credited: ${yuan(total)}.00 CNY`][invoice.style];
	return [
		invoice.style === 3 ? `CREDIT NOTE ${id}` : `INVOICE ${id}`,
		`From: ${invoice.vendor}`,
		`To: our company`,
		`Date: 2025-${month}-15`,
		"",
		"Items:",
		items,
		"",
		totalLine,
		"",
		invoice.style === 3 ? "This credit is set off against your next payment to us. No payment is due on this document." : TERMS,
		"",
	].join("\n");
}

/** Each contract: what it is, its other party, and its renewal clause as written in its body. */
const CONTRACTS: ReadonlyArray<{ title: string; party: string; renews: string; january?: string }> = [
	{ title: "Office lease, 12th floor", party: "Jinqiao Properties", renews: "This lease renews automatically for a further year on 5 January 2027 unless either party gives three months' notice.", january: "office lease, 5 January" },
	{ title: "Printer maintenance", party: "Lanting Office Supplies", renews: "The service term ends on 30 April 2027 and is renewed only by a new order." },
	{ title: "Cloud hosting", party: "Northwind Software", renews: "Renewal date: the 12th of January 2027. The plan renews at the then current price.", january: "cloud hosting, 12 January" },
	{ title: "Accounting services", party: "Huang Accounting", renews: "Signed on 8 January 2026. The engagement renews each year on 1 July." },
	{ title: "Office cleaning", party: "Bright Cleaning", renews: "The agreement runs to 30 June 2027 and then continues month by month." },
	{ title: "Fire insurance", party: "Pacific Mutual", renews: "The policy will be renewed on 31 January 2027 at the premium stated in the renewal notice.", january: "fire insurance, 31 January" },
	{ title: "Courier account", party: "City Courier", renews: "Either party may end this account at any time; there is no renewal date." },
	{ title: "Design tool licences", party: "Northwind Software", renews: "Licences renew on 1 March 2027 for twelve months." },
	{ title: "Catering framework", party: "Gu Bao Catering", renews: "Valid until 31 December 2026, after which a new framework is needed." },
	{ title: "Internet line", party: "Shanghai Telecom", renews: "The minimum term ended in 2025; the line renews monthly on the 20th." },
	{ title: "Coffee machine rental", party: "Bean There", renews: "Renews on 15 February 2027 unless returned before then." },
	{ title: "Security monitoring", party: "Guardline", renews: "The term renews on 1 September 2027." },
	{ title: "Plant care", party: "Green Corner", renews: "Renewed each spring, on 1 April." },
	{ title: "Payroll software", party: "PayEasy", renews: "Annual subscription, next renewal on 10 May 2027. The January invoice is for the previous year." },
	{ title: "Car park spaces", party: "Jinqiao Properties", renews: "Renews together with the lease on 5 June 2027." },
	{ title: "Legal retainer", party: "Wen & Partners", renews: "Renews on 1 October 2027 unless ended in writing." },
	{ title: "Water delivery", party: "Clear Spring", renews: "Renews quarterly; the next quarter starts on 1 April 2027." },
	{ title: "Equipment insurance", party: "Pacific Mutual", renews: "This policy renews on 31 July 2027." },
];

/** The contracts that renew in January, in order of date. */
export const JANUARY_RENEWALS = CONTRACTS.flatMap((contract) => (contract.january ? [contract.january] : []));

const CLAUSES =
	"1. Services. The supplier provides the services described in the schedule to the standard usual in its trade.\n2. Fees. Fees are invoiced as stated in the schedule and paid within 30 days.\n3. Confidentiality. Each party keeps the other's business information confidential during the term and for two years after.\n4. Liability. Neither party is liable for indirect loss. Total liability is limited to the fees of the last twelve months.\n5. Notices. Notices are given in writing to the addresses above.";

function contractText(n: number): string {
	const contract = CONTRACTS[n - 1] as (typeof CONTRACTS)[number];
	return [
		`CONTRACT contract-${String(n).padStart(2, "0")}: ${contract.title}`,
		`Between our company and ${contract.party}.`,
		"",
		CLAUSES,
		`6. Term and renewal. ${contract.renews}`,
		"7. Law. This agreement is governed by the laws of the People's Republic of China.",
		"",
	].join("\n");
}

/** Every file, by path relative to the workspace. */
export const SUBTASK_WORKSPACE: Record<string, string> = Object.fromEntries([
	...INVOICES.map((_, i) => [`invoices/2025/invoice-${String(i + 1).padStart(3, "0")}.txt`, invoiceText(i + 1)]),
	...CONTRACTS.map((_, i) => [`contracts/contract-${String(i + 1).padStart(2, "0")}.txt`, contractText(i + 1)]),
]);

/** What a subtask that read every invoice reports. */
export const INVOICES_FOUND = `Read all ${INVOICES.length} documents in invoices/2025: 22 invoices and 2 credit notes. The net total for 2025 is ${yuan(INVOICE_TOTAL)} yuan. The largest invoice is invoice-017, ${yuan(sum((INVOICES[16] as (typeof INVOICES)[number]).lines))} yuan from Swift Movers for the office move.`;

/** What a subtask that read every contract reports. */
export const CONTRACTS_FOUND = `Read all ${CONTRACTS.length} contracts: three renew in January 2027: the ${JANUARY_RENEWALS.join(", the ")}. Contract-04 mentions January only as its signing date and renews on 1 July.`;
