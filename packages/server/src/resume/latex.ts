/**
 * Turns a LaTeX resume into readable plain text without running TeX. It keeps the
 * words and the line structure and drops the markup. Good enough for the model to
 * read; anything it misses shows up on the review screen.
 */
export function latexToText(source: string): string {
  let s = source.replace(/\r\n?/g, '\n');
  // Comments: an unescaped % to the end of the line.
  s = s.replace(/(^|[^\\])%.*$/gm, '$1');
  // Only the document body matters.
  const begin = s.indexOf('\\begin{document}');
  const end = s.indexOf('\\end{document}');
  if (begin >= 0) s = s.slice(begin + '\\begin{document}'.length, end > begin ? end : undefined);

  // Links keep their text and address.
  s = s.replace(/\\(?:href)\{([^{}]*)\}\{([^{}]*)\}/g, '$2 ($1)');
  s = s.replace(/\\(?:section|subsection|subsubsection)\*?\{([^{}]*)\}/g, '\n$1\n');
  s = s.replace(/\\item\s*/g, '\n- ');
  s = s.replace(/\\\\(\[[^\]]*\])?/g, '\n');
  s = s.replace(
    /\\(?:hfill|quad|qquad|newline|par|noindent|centering|vspace\*?\{[^}]*\}|hspace\*?\{[^}]*\})/g,
    ' ',
  );
  s = s.replace(/\\(?:begin|end)\{[^}]*\}(\[[^\]]*\])?(\{[^}]*\})?/g, '\n');
  // Arguments of a custom macro like \role{Title}{Dates} stay apart: "Title | Dates".
  s = s.replace(/\}\s*\{/g, '} | {');
  s = s.replace(/\\textbar(\{\})?/g, '|');
  s = s
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%')
    .replace(/\\\$/g, '$')
    .replace(/\\#/g, '#')
    .replace(/\\_/g, '_');
  s = s.replace(/--/g, '-').replace(/~/g, ' ');
  // Formatting commands with one argument keep the argument: \textbf{x} -> x.
  for (let i = 0; i < 5; i++) s = s.replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?\{([^{}]*)\}/g, '$2');
  // Any command left, like \LARGE, goes.
  s = s.replace(/\\[a-zA-Z]+\*?/g, '');
  s = s.replace(/[{}]/g, '');
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, i, all) => line !== '' || (i > 0 && all[i - 1] !== ''))
    .join('\n')
    .trim();
}
