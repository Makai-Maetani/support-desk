// Tiny keyword rules that guess a category and bump the priority for obviously serious tickets.
// Deliberately simple: easy to read, easy to explain in an interview, easy to replace with something smarter.

const CATEGORY_RULES = [
  ['billing', /\b(invoice|refund|charge[ds]?|payment|billing|subscription|receipt|credit card|overcharged)\b/i],
  ['account', /\b(password|log ?in|sign ?in|2fa|two[- ]factor|locked out|account|email change|username)\b/i],
  ['technical', /\b(error|bug|crash(es|ed)?|broken|not working|doesn'?t work|won'?t load|timeout|500|stuck|slow)\b/i],
  ['feature_request', /\b(feature|would be great|suggestion|suggest|wish|it would help if|please add)\b/i],
];

const URGENT = /\b(outage|down for (everyone|all)|data loss|lost (all )?my data|security|breach|hacked|urgent|asap|production is down)\b/i;
const HIGH = /\b(can'?t (access|log ?in|pay)|blocked|deadline|double[- ]charged|cannot)\b/i;

export function classify({ subject = '', description = '' }) {
  const text = `${subject}\n${description}`;
  const category = CATEGORY_RULES.find(([, re]) => re.test(text))?.[0] || 'general';
  const priority = URGENT.test(text) ? 'urgent' : HIGH.test(text) ? 'high' : null;
  return { category, priority };
}

// Remove quoted replies and signatures from inbound email text so threads stay readable.
export function stripQuotedReply(text = '') {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (const line of lines) {
    if (/^On .+wrote:\s*$/i.test(line.trim())) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)/i.test(line.trim())) break;
    if (/^_{5,}$/.test(line.trim())) break;
    if (/^From:\s.+/.test(line) && out.length > 2) break;
    if (line.startsWith('>')) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}
