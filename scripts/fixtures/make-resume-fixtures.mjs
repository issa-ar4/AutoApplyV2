// Writes the invented resume fixtures in tests/fixtures/resumes.
// Run with: node scripts/fixtures/make-resume-fixtures.mjs
// Every person, employer and school here is made up.
import { writeFileSync } from 'node:fs';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';

const out = new URL('../../tests/fixtures/resumes/', import.meta.url);

// --- Robin Vale: a one-page PDF written by hand (Helvetica, plain text lines) ---
const robin = [
  ['b', 'ROBIN VALE'],
  ['n', 'robin.vale@example.test | 416-555-0142 | Toronto, ON | github.com/robinvale-example'],
  ['h', 'EXPERIENCE'],
  ['b', 'Data Analyst, Northwind Robotics, Toronto, ON (May 2024 - Present)'],
  ['n', '- Built 14 Power BI dashboards tracking production downtime for 3 plants'],
  ['n', '- Cut monthly reporting time from 6 hours to 45 minutes by automating SQL extracts'],
  ['n', '- Partnered with maintenance leads to rank 120 failure codes by cost'],
  ['b', 'Operations Analyst Intern, Blue Heron Foods, Mississauga, ON (Jan 2023 - Aug 2023)'],
  ['n', '- Modelled warehouse pick paths in Python, reducing average walk distance by 11%'],
  ['n', '- Cleaned 2 years of order data (1.2M rows) for a demand forecast'],
  ['h', 'EDUCATION'],
  ['b', 'University of Lakeshore, BASc Industrial Engineering (2019 - 2024)'],
  ['n', "- Dean's List, 4 terms"],
  ['h', 'SKILLS'],
  ['n', 'Analytics: SQL, Python, pandas, Power BI, Excel'],
  ['n', 'Methods: Lean Six Sigma, time studies, forecasting'],
  ['h', 'CERTIFICATIONS'],
  ['n', 'Lean Six Sigma Green Belt, Example Quality Institute (2023)'],
];

function pdfEscape(s) {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function makePdf(lines) {
  let y = 760;
  const ops = [];
  for (const [kind, text] of lines) {
    if (kind === 'h') y -= 8;
    const font = kind === 'n' ? 'F1' : 'F2';
    const size = kind === 'h' ? 12 : 10;
    ops.push(`BT /${font} ${size} Tf 50 ${y} Td (${pdfEscape(text)}) Tj ET`);
    y -= 15;
  }
  const stream = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

writeFileSync(new URL('robin-vale.pdf', out), makePdf(robin));

// --- Amara Okonjo: DOCX built with the docx package ---
const p = (text, opts = {}) => new Paragraph({ children: [new TextRun({ text, ...opts })] });
const h = (text) => new Paragraph({ text, heading: HeadingLevel.HEADING_2 });
const bullet = (text) => new Paragraph({ text, bullet: { level: 0 } });

const amara = new Document({
  creator: 'AutoApplyV2 fixtures',
  sections: [
    {
      children: [
        new Paragraph({ text: 'Amara Okonjo', heading: HeadingLevel.HEADING_1 }),
        p('amara.okonjo@example.test | Vancouver, BC | linkedin.com/in/amara-okonjo-example'),
        h('Summary'),
        p('Full-stack developer who likes boring, reliable systems and fast checkouts.'),
        h('Experience'),
        p('Software Developer, Quill & Co, Vancouver, BC, Mar 2022 – Present', { bold: true }),
        bullet('Shipped a React checkout used by 40,000 monthly customers'),
        bullet('Moved 9 services from cron jobs to a queue, cutting failed jobs by 70%'),
        p('Junior Developer, Harbourlight Studios, Remote, Jun 2020 – Feb 2022', { bold: true }),
        bullet('Wrote integration tests that raised coverage from 38% to 81%'),
        h('Projects'),
        p('Trailmark, route planner for cyclists (TypeScript, Mapbox)', { bold: true }),
        bullet('Reached 1,200 weekly users after a launch post'),
        h('Education'),
        p('Coastline Institute of Technology, Diploma in Computer Systems, 2018 – 2020'),
        h('Skills'),
        p('Languages: TypeScript, Python, Go'),
        p('Tools: React, Node.js, PostgreSQL, Docker'),
      ],
    },
  ],
});

writeFileSync(new URL('amara-okonjo.docx', out), await Packer.toBuffer(amara));
console.log('Wrote robin-vale.pdf and amara-okonjo.docx');
