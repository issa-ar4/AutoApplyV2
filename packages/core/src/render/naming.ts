/**
 * File names in the form First_Last_Company_Role.pdf. Each part is ASCII letters
 * and digits in PascalCase, so the name survives every upload form and email
 * client: "Robin Vale", "Quill & Co", "Software Developer, Checkout" becomes
 * Robin_Vale_QuillCo_SoftwareDeveloperCheckout.pdf.
 */

const MAX_PART = 40;

function part(text: string): string {
  const words = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const joined = words.map((w) => w[0]?.toUpperCase() + w.slice(1)).join('');
  return joined.slice(0, MAX_PART);
}

export function resumeFileName(
  person: string,
  company: string,
  role: string,
  extension: 'pdf' | 'docx',
): string {
  const names = person.trim().split(/\s+/).filter(Boolean);
  const first = part(names[0] ?? '') || 'Resume';
  const last = names.length > 1 ? part(names.at(-1) ?? '') : '';
  return `${[first, last, part(company), part(role)].filter(Boolean).join('_')}.${extension}`;
}
