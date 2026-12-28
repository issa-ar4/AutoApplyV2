import { expect, test } from '@playwright/test';
import { renderResumeHtml } from '../packages/core/src/render/html.ts';
import type { AssembledResume } from '../packages/core/src/tailor/assemble.ts';
import { PlaywrightPdfEngine } from '../packages/server/src/render/pdf.ts';

/** The real PDF engine on an invented resume: page counting and the PDF itself. */
function resume(bulletsPerJob: number): AssembledResume {
  const job = (i: number) => ({
    id: `exp_${i}`,
    heading: `Analyst ${i}`,
    subheading: 'Northwind Robotics',
    start: '2020',
    end: 'Present',
    bullets: Array.from({ length: bulletsPerJob }, (_, j) => ({
      text: `Built dashboard number ${j} that tracked downtime across three plants and cut reporting time for the maintenance team`,
      sourceIds: ['b_x'],
      weight: 'medium' as const,
      path: `experience.${i}.bullets.${j}`,
    })),
  });
  return {
    contact: { name: 'Robin Vale', email: 'robin.vale@example.test', links: [] },
    experience: [job(0), job(1), job(2)],
    projects: [],
    education: [],
    skills: ['SQL', 'Power BI'],
    certifications: [],
  };
}

test('counts pages and prints a PDF', async () => {
  const engine = new PlaywrightPdfEngine();
  try {
    expect(await engine.pageCount(renderResumeHtml(resume(3)))).toBe(1);
    expect(await engine.pageCount(renderResumeHtml(resume(25)))).toBeGreaterThan(1);
    const pdf = await engine.pdf(renderResumeHtml(resume(3)));
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe('%PDF-');
    expect(pdf.byteLength).toBeGreaterThan(1000);
  } finally {
    await engine.close();
  }
});
