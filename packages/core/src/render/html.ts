import type { AssembledEntry, AssembledResume } from '../tailor/assemble.ts';

/**
 * The one resume template: ATS-safe, so one column, standard headings, real
 * text in reading order, no tables, images, columns or icons. Every value is
 * escaped. The same layout feeds the PDF and, through the same assembled
 * resume, the DOCX.
 */

export const PAGE = {
  /** US Letter, the Canadian and US default. */
  widthIn: 8.5,
  heightIn: 11,
  marginIn: 0.5,
} as const;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const dateRange = (start?: string, end?: string) => [start, end].filter(Boolean).join(' – ');

const STYLE = `
@page { size: ${PAGE.widthIn}in ${PAGE.heightIn}in; margin: ${PAGE.marginIn}in; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; line-height: 1.3; color: #000; }
h1 { font-size: 18pt; margin: 0 0 2pt; }
.contact { margin: 0 0 6pt; }
h2 { font-size: 11.5pt; text-transform: uppercase; letter-spacing: 0.5pt; margin: 10pt 0 3pt; border-bottom: 1px solid #000; padding-bottom: 1pt; }
.entry { margin: 0 0 5pt; break-inside: avoid; }
.entry-head { margin: 0; font-weight: bold; }
.entry-meta { margin: 0; }
ul { margin: 2pt 0 0 14pt; padding: 0; }
li { margin: 0 0 1pt; }
p { margin: 0 0 2pt; }
`;

function entryHtml(e: AssembledEntry): string {
  const head = [e.heading, e.subheading]
    .filter(Boolean)
    .map((s) => escapeHtml(s ?? ''))
    .join(', ');
  const meta = [e.location, dateRange(e.start, e.end)]
    .filter(Boolean)
    .map((s) => escapeHtml(s ?? ''));
  const bullets = e.bullets.length
    ? `<ul>${e.bullets.map((b) => `<li data-path="${escapeHtml(b.path)}">${escapeHtml(b.text)}</li>`).join('')}</ul>`
    : '';
  return `<div class="entry"><p class="entry-head">${head}</p>${
    meta.length ? `<p class="entry-meta">${meta.join(' | ')}</p>` : ''
  }${bullets}</div>`;
}

const section = (title: string, body: string) => (body ? `<h2>${title}</h2>${body}` : '');

export function renderResumeHtml(resume: AssembledResume): string {
  const c = resume.contact;
  const contact = [c.email, c.phone, c.location, ...c.links.map((l) => l.url)]
    .filter(Boolean)
    .map((s) => escapeHtml(s ?? ''))
    .join(' | ');
  const body = [
    `<h1>${escapeHtml(c.name)}</h1>`,
    contact ? `<p class="contact">${contact}</p>` : '',
    resume.summary ? section('Summary', `<p>${escapeHtml(resume.summary)}</p>`) : '',
    section('Experience', resume.experience.map(entryHtml).join('')),
    section('Projects', resume.projects.map(entryHtml).join('')),
    section('Education', resume.education.map(entryHtml).join('')),
    resume.skills.length
      ? section('Skills', `<p>${resume.skills.map(escapeHtml).join(', ')}</p>`)
      : '',
    section(
      'Certifications',
      resume.certifications
        .map(
          (cert) =>
            `<p>${escapeHtml([cert.name, cert.issuer].filter(Boolean).join(', '))}${
              cert.date ? ` (${escapeHtml(cert.date)})` : ''
            }</p>`,
        )
        .join(''),
    ),
  ].join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(c.name)}</title>
<style>${STYLE}</style></head>
<body>
${body}
</body></html>`;
}
