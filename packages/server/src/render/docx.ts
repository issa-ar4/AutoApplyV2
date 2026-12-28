import { dateRange, type AssembledEntry, type AssembledResume } from '@autoapply/core';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

/**
 * The DOCX twin of the HTML template: the same one-column order, built-in
 * heading styles, real bullets, no tables or images, so applicant tracking
 * systems read it the same way.
 */

const FONT = 'Arial';
/** Half-points: 21 = 10.5 pt. */
const SIZE = 21;
/** Twips: 720 = 0.5 in. */
const MARGIN = 720;

const run = (text: string, bold = false) => new TextRun({ text, bold, font: FONT, size: SIZE });

function heading(text: string) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 200, after: 60 },
    border: { bottom: { style: 'single', size: 6, color: '000000', space: 1 } },
    children: [new TextRun({ text: text.toUpperCase(), bold: true, font: FONT, size: 23 })],
  });
}

function entry(e: AssembledEntry): Paragraph[] {
  const head = [e.heading, e.subheading].filter(Boolean).join(', ');
  const meta = [e.location, dateRange(e.start, e.end)].filter(Boolean).join(' | ');
  return [
    new Paragraph({ spacing: { before: 80 }, children: [run(head, true)] }),
    ...(meta ? [new Paragraph({ children: [run(meta)] })] : []),
    ...e.bullets.map((b) => new Paragraph({ bullet: { level: 0 }, children: [run(b.text)] })),
  ];
}

function section(title: string, entries: AssembledEntry[]): Paragraph[] {
  return entries.length ? [heading(title), ...entries.flatMap(entry)] : [];
}

export async function renderDocx(resume: AssembledResume): Promise<Uint8Array> {
  const c = resume.contact;
  const contact = [c.email, c.phone, c.location, ...c.links.map((l) => l.url)]
    .filter(Boolean)
    .join(' | ');
  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.LEFT,
      children: [new TextRun({ text: c.name, bold: true, font: FONT, size: 36 })],
    }),
    ...(contact ? [new Paragraph({ children: [run(contact)] })] : []),
    ...(resume.summary
      ? [heading('Summary'), new Paragraph({ children: [run(resume.summary)] })]
      : []),
    ...section('Experience', resume.experience),
    ...section('Projects', resume.projects),
    ...section('Education', resume.education),
    ...(resume.skills.length
      ? [heading('Skills'), new Paragraph({ children: [run(resume.skills.join(', '))] })]
      : []),
    ...(resume.certifications.length
      ? [
          heading('Certifications'),
          ...resume.certifications.map(
            (cert) =>
              new Paragraph({
                children: [
                  run(
                    `${[cert.name, cert.issuer].filter(Boolean).join(', ')}${cert.date ? ` (${cert.date})` : ''}`,
                  ),
                ],
              }),
          ),
        ]
      : []),
  ];
  const doc = new Document({
    creator: c.name,
    title: `${c.name} resume`,
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840 },
            margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
          },
        },
        children,
      },
    ],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}
