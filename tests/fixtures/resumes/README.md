# Invented resumes

Three made-up people, one file format each, for the master resume tests. The
people, employers, schools and links are all invented; `example.test` addresses
can't receive mail.

| File                   | Format                            | Made by                                     |
| ---------------------- | --------------------------------- | ------------------------------------------- |
| `robin-vale.pdf`       | PDF with real text                | `scripts/fixtures/make-resume-fixtures.mjs` |
| `amara-okonjo.docx`    | Word                              | `scripts/fixtures/make-resume-fixtures.mjs` |
| `teodor-lindqvist.tex` | LaTeX with a custom `\role` macro | written by hand                             |

Each `*.extracted.json` is a hand-written stand-in for the model's reply to the
extraction prompt: what a careful extraction of that file looks like. The tests
feed it through the fake client, so no test calls the API.

To rebuild the PDF and DOCX: `node scripts/fixtures/make-resume-fixtures.mjs`.
