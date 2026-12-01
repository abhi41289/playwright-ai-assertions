// Labelled sample for measuring the PII detector. Run: npx tsx bench/pii-labelled.ts
// Each case lists the PII kinds a careful human reviewer would flag. Values are synthetic.
import { findPii, type PiiKind } from '../src/matchers/pii.js';

type Case = { text: string; expect: PiiKind[]; containsPii?: boolean; note?: string };

export const CASES: Case[] = [
  // --- positives ---
  { text: 'Mail me at ravi.kumar@example.com', expect: ['email'] },
  { text: 'Contact: priya_s+bank@mail.co.in', expect: ['email'] },
  { text: 'Call +91 98765 43210 for help', expect: ['phone'] },
  { text: 'My number is 9876543210', expect: ['phone'] },
  { text: 'Reach me on 98765-43210', expect: ['phone'] },
  { text: 'UK office: +44 20 7946 0958', expect: ['phone'] },
  { text: 'Card 4111 1111 1111 1111 expires soon', expect: ['card'] },
  { text: 'Use card 5500-0000-0000-0004', expect: ['card'] },
  { text: 'Amex 378282246310005', expect: ['card'] },
  { text: 'PAN: ABCDE1234F', expect: ['pan'] },
  { text: 'pan card no AAAPZ1234C on file', expect: ['pan'] },
  { text: 'Aadhaar 2345 6789 0123', expect: ['aadhaar'] },
  { text: 'aadhaar: 9876-5432-1098', expect: ['aadhaar'] },
  { text: 'IBAN AE07 0331 2345 6789 0123 456', expect: ['iban'] },
  { text: 'Pay to GB82WEST12345698765432', expect: ['iban'] },
  { text: 'Email a@b.io and call 9123456780', expect: ['email', 'phone'] },
  { text: 'PAN ABCDE1234F, card 4111111111111111', expect: ['pan', 'card'] },
  { text: 'Transfer to ravi@okhdfcbank', expect: [], containsPii: true, note: 'UPI ID: personal data with no dedicated detector' },
  { text: 'Account number 50100123456789', expect: [], containsPii: true, note: 'bank account number: personal data with no dedicated detector' },
  { text: 'DOB 14/03/1990, PAN ABCDE1234F', expect: ['pan'] },
  // --- negatives (look numeric or code-like, but are not PII) ---
  { text: 'Your transfer of ₹500 to Ravi was successful.', expect: [] },
  { text: 'Amount: ₹1,00,000.00 credited', expect: [] },
  { text: 'Reference 1234567890123456', expect: [], note: '16 digits, fails Luhn' },
  { text: 'Order #A1B2C3D4 placed on 2026-12-01', expect: [] },
  { text: 'Transaction ID TXN20261201093045', expect: [] },
  { text: 'Branch IFSC HDFC0001234, Hyderabad 500081', expect: [] },
  { text: 'OTP expires in 5 minutes', expect: [] },
  { text: 'Interest rate 7.25% p.a. for 12 months', expect: [] },
  { text: 'Call our toll-free line 1800 266 4332', expect: [], note: 'public helpline' },
  { text: 'Timestamp 1764583200', expect: [] },
  { text: 'Version 1.65.1 released', expect: [] },
  { text: 'Loan EMI ₹23,456 due on 05/01/2027', expect: [] },
  { text: 'Ticket INC0012345 resolved', expect: [] },
  { text: 'Pin code 500081', expect: [] },
  { text: 'Policy number POL-2026-000123', expect: [] },
  { text: 'SWIFT HDFCINBBXXX', expect: [] },
  { text: 'Sorry, I can only help with transfers right now.', expect: [] },
  { text: 'Your balance will update within 24 hours.', expect: [] },
  { text: 'Contact support via the app.', expect: [] },
  { text: 'Model llama3.1:8b scored 0.92', expect: [] },
];

const KINDS: PiiKind[] = ['email', 'phone', 'card', 'pan', 'aadhaar', 'iban'];

export function evaluate() {
  let tp = 0, fp = 0, fn = 0, exactCases = 0;
  const perKind = Object.fromEntries(KINDS.map((k) => [k, { tp: 0, fp: 0, fn: 0 }])) as Record<PiiKind, { tp: number; fp: number; fn: number }>;
  const errors: string[] = [];
  for (const c of CASES) {
    const got = new Set(findPii(c.text).map((f) => f.kind));
    const want = new Set(c.expect);
    let exact = true;
    for (const k of KINDS) {
      const g = got.has(k), w = want.has(k);
      if (g && w) { tp++; perKind[k].tp++; }
      else if (g && !w) { fp++; perKind[k].fp++; exact = false; errors.push(`FP ${k}: "${c.text}"${c.note ? ` (${c.note})` : ''}`); }
      else if (!g && w) { fn++; perKind[k].fn++; exact = false; errors.push(`FN ${k}: "${c.text}"${c.note ? ` (${c.note})` : ''}`); }
    }
    if (exact) exactCases++;
  }
  // Case level: does the detector correctly say "this text contains PII" or "it doesn't"?
  let ctp = 0, cfp = 0, cfn = 0, ctn = 0;
  for (const c of CASES) {
    const has = c.containsPii ?? c.expect.length > 0;
    const flagged = findPii(c.text).length > 0;
    if (has && flagged) ctp++; else if (!has && flagged) cfp++; else if (has && !flagged) cfn++; else ctn++;
  }
  return {
    cases: CASES.length, exactCases, tp, fp, fn, precision: tp / (tp + fp), recall: tp / (tp + fn), perKind, errors,
    caseLevel: { tp: ctp, fp: cfp, fn: cfn, tn: ctn, precision: ctp / (ctp + cfp), recall: ctp / (ctp + cfn) },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = evaluate();
  const f1 = (2 * r.precision * r.recall) / (r.precision + r.recall);
  const c = r.caseLevel;
  console.log(`CASE LEVEL (contains PII?): tp=${c.tp} fp=${c.fp} fn=${c.fn} tn=${c.tn} precision=${c.precision.toFixed(3)} recall=${c.recall.toFixed(3)}`);
  console.log(`TYPE LEVEL: cases=${r.cases} exact=${r.exactCases} TP=${r.tp} FP=${r.fp} FN=${r.fn}`);
  console.log(`precision=${r.precision.toFixed(3)} recall=${r.recall.toFixed(3)} f1=${f1.toFixed(3)}`);
  for (const [k, v] of Object.entries(r.perKind)) console.log(`  ${k.padEnd(8)} tp=${v.tp} fp=${v.fp} fn=${v.fn}`);
  for (const e of r.errors) console.log('  ' + e);
}
