import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { latexToText } from './latex.ts';
import { MAX_RESUME_BYTES, detectFormat, readResumeFile, ResumeFileError } from './read.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../../tests/fixtures/resumes/${name}`, import.meta.url));

describe('readResumeFile', () => {
  it('reads the PDF', async () => {
    const { format, text } = await readResumeFile('robin-vale.pdf', fixture('robin-vale.pdf'));
    expect(format).toBe('pdf');
    expect(text).toContain('ROBIN VALE');
    expect(text).toContain(
      'Cut monthly reporting time from 6 hours to 45 minutes by automating SQL extracts',
    );
  });

  it('reads the DOCX', async () => {
    const { format, text } = await readResumeFile(
      'Amara Okonjo.DOCX',
      fixture('amara-okonjo.docx'),
    );
    expect(format).toBe('docx');
    expect(text).toContain(
      'Moved 9 services from cron jobs to a queue, cutting failed jobs by 70%',
    );
    expect(text).not.toMatch(/\n{3,}/);
  });

  it('reads the LaTeX source without its markup', async () => {
    const { format, text } = await readResumeFile(
      'teodor-lindqvist.tex',
      fixture('teodor-lindqvist.tex'),
    );
    expect(format).toBe('tex');
    expect(text).toContain('Process Engineer, Fjordline Packaging | 2021-Present');
    expect(text).toContain('Led a 5-person kaizen team on scrap reduction (scrap down 18%)');
    expect(text).toContain('FMEA & root-cause analysis');
    expect(text).not.toMatch(/\\[a-zA-Z]|[{}]/);
    expect(text).not.toContain('documentclass');
  });

  it('reads plain text and Markdown as they are', async () => {
    const body = '# Sam Doe\n\n- Ran the night shift for 2 years at a made-up depot\r\n';
    for (const name of ['resume.txt', 'resume.md']) {
      const { text } = await readResumeFile(name, Buffer.from(body));
      expect(text).toBe('# Sam Doe\n\n- Ran the night shift for 2 years at a made-up depot');
    }
  });

  it('refuses empty, huge and nearly empty files', async () => {
    await expect(readResumeFile('a.txt', new Uint8Array())).rejects.toThrow(ResumeFileError);
    await expect(readResumeFile('a.txt', new Uint8Array(MAX_RESUME_BYTES + 1))).rejects.toThrow(
      /5 MB/,
    );
    await expect(readResumeFile('a.txt', Buffer.from('Sam Doe'))).rejects.toThrow(/scanned/);
  });
});

describe('detectFormat', () => {
  const pdf = Buffer.from('%PDF-1.4 rest');
  const zip = Buffer.from('PK\u0003\u0004 rest');

  it('goes by extension and checks the bytes agree', () => {
    expect(detectFormat('cv.pdf', pdf)).toBe('pdf');
    expect(detectFormat('cv.docx', zip)).toBe('docx');
    expect(detectFormat('cv.latex', Buffer.from('x'))).toBe('tex');
    expect(detectFormat('cv.markdown', Buffer.from('x'))).toBe('md');
    expect(() => detectFormat('cv.pdf', zip)).toThrow(/not a PDF/);
    expect(() => detectFormat('cv.docx', pdf)).toThrow(/not a Word/);
  });

  it('refuses other formats with a hint', () => {
    expect(() => detectFormat('cv.doc', zip)).toThrow(/\.docx or PDF/);
    expect(() => detectFormat('cv.pages', zip)).toThrow(ResumeFileError);
    expect(() => detectFormat('cv', zip)).toThrow(ResumeFileError);
  });
});

describe('latexToText', () => {
  it('drops comments but keeps escaped percent signs', () => {
    expect(latexToText('Cut waste 18\\% % internal note\nNext line')).toBe(
      'Cut waste 18%\nNext line',
    );
  });

  it('keeps link text and address', () => {
    expect(latexToText('\\href{https://example.test}{Site}')).toBe('Site (https://example.test)');
  });

  it('turns items into dash lines and strips formatting', () => {
    const text = latexToText(
      '\\begin{document}\\section{Skills}\\begin{itemize}\\item \\textbf{SQL} and \\emph{R}\\end{itemize}\\end{document}',
    );
    expect(text).toBe('Skills\n\n- SQL and R');
  });
});
