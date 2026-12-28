import { describe, expect, it } from 'vitest';
import type { AssembledResume } from '../tailor/assemble.ts';
import {
  dropBullet,
  escapeHtml,
  fitToPages,
  nextBulletToDrop,
  renderResumeHtml,
  resumeFileName,
} from './index.ts';

type Weight = 'high' | 'medium' | 'low';
const bullets = (section: string, i: number, weights: Weight[]) =>
  weights.map((weight, j) => ({
    text: `${section} ${i} line ${j}`,
    sourceIds: ['b_x'],
    weight,
    path: `${section}.${i}.bullets.${j}`,
  }));

function resume(): AssembledResume {
  return {
    contact: {
      name: 'Robin Vale',
      email: 'robin.vale@example.test',
      location: 'Toronto, ON',
      links: [{ label: 'GitHub', url: 'github.com/robinvale-example' }],
    },
    summary: 'Analyst <who> builds "dashboards" & pipelines.',
    experience: [
      {
        id: 'exp_a',
        heading: 'Data Analyst',
        subheading: 'Northwind Robotics',
        location: 'Toronto, ON',
        start: 'May 2024',
        end: 'Present',
        bullets: bullets('experience', 0, ['high', 'low', 'medium', 'low']),
      },
      {
        id: 'exp_b',
        heading: 'Intern',
        subheading: 'Blue Heron Foods',
        start: 'Jan 2023',
        end: 'Aug 2023',
        bullets: bullets('experience', 1, ['low', 'low']),
      },
    ],
    projects: [],
    education: [
      { id: 'edu_a', heading: 'University of Lakeshore', subheading: 'BASc', bullets: [] },
    ],
    skills: ['SQL', 'C++'],
    certifications: [{ id: 'cert_a', name: 'Lean Six Sigma Green Belt', date: '2023' }],
  };
}

describe('renderResumeHtml', () => {
  const html = renderResumeHtml(resume());

  it('uses one column of standard headings and real text', () => {
    for (const heading of ['Summary', 'Experience', 'Education', 'Skills', 'Certifications']) {
      expect(html).toContain(`<h2>${heading}</h2>`);
    }
    expect(html).not.toContain('<h2>Projects</h2>');
    expect(html).not.toMatch(/<(table|img|svg|canvas|iframe)\b/);
    expect(html).toContain('Data Analyst, Northwind Robotics');
    expect(html).toContain('Toronto, ON | May 2024 – Present');
    expect(html).toContain('<li data-path="experience.0.bullets.0">experience 0 line 0</li>');
  });

  it('escapes everything it prints', () => {
    expect(html).toContain('Analyst &lt;who&gt; builds &quot;dashboards&quot; &amp; pipelines.');
    expect(escapeHtml(`<script>alert('x')</script>`)).toBe(
      '&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;',
    );
  });
});

describe('one-page fit', () => {
  it("drops low lines first, from the longest entry, last line first, never an entry's first line", () => {
    let r = resume();
    const order: string[] = [];
    for (let path = nextBulletToDrop(r); path; path = nextBulletToDrop(r)) {
      order.push(path);
      r = dropBullet(r, path);
    }
    expect(order).toEqual([
      'experience.0.bullets.3',
      'experience.0.bullets.1',
      'experience.1.bullets.1',
      'experience.0.bullets.2',
    ]);
    expect(r.experience.map((e) => e.bullets.length)).toEqual([1, 1]);
  });

  it('stops as soon as it fits, and says so when it never does', async () => {
    const lines = (r: AssembledResume) => r.experience.reduce((n, e) => n + e.bullets.length, 0);
    const fit = await fitToPages(resume(), (r) => Promise.resolve(lines(r) > 4 ? 2 : 1));
    expect(fit).toMatchObject({ pages: 1, fits: true });
    expect(fit.dropped).toEqual(['experience.0.bullets.3', 'experience.0.bullets.1']);

    const never = await fitToPages(resume(), () => Promise.resolve(2));
    expect(never.fits).toBe(false);
    expect(never.dropped).toHaveLength(4);

    const already = await fitToPages(resume(), () => Promise.resolve(1));
    expect(already.dropped).toEqual([]);
  });
});

describe('resumeFileName', () => {
  it('builds First_Last_Company_Role from plain ASCII parts', () => {
    expect(resumeFileName('Robin Vale', 'Quill & Co', 'Software Developer, Checkout', 'pdf')).toBe(
      'Robin_Vale_QuillCo_SoftwareDeveloperCheckout.pdf',
    );
    expect(
      resumeFileName('José María López', 'Fjordline Packaging', 'Process Engineer', 'docx'),
    ).toBe('Jose_Lopez_FjordlinePackaging_ProcessEngineer.docx');
    expect(resumeFileName('Teodor', 'A', 'B', 'pdf')).toBe('Teodor_A_B.pdf');
    expect(resumeFileName('Ana Ng', 'Northwind', 'x'.repeat(80), 'pdf')).toBe(
      `Ana_Ng_Northwind_X${'x'.repeat(39)}.pdf`,
    );
  });
});
