# Saved job-board JSON

Responses in the shape of the public job-board APIs, for invented employers.
Nothing here was fetched from a real board.

| File                                            | Stands for                                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `greenhouse-northwindrobotics.json`             | `GET boards-api.greenhouse.io/v1/boards/northwindrobotics`                                             |
| `greenhouse-northwindrobotics-jobs.json`        | `.../jobs?content=true`: one current job and one posted in September                                   |
| `greenhouse-northwindrobotics-job-4012345.json` | `.../jobs/4012345?questions=true`, with form questions                                                 |
| `lever-blueheronfoods.json`                     | `GET api.lever.co/v0/postings/blueheronfoods?mode=json`: one current, one from November                |
| `ashby-quillco.json`                            | `GET api.ashbyhq.com/posting-api/job-board/quillco?includeCompensation=true`: one listed, one unlisted |

`../pages/` holds career pages for a made-up studio: a normal posting with
JSON-LD and hidden text that tries to give the model instructions, a page that
only renders with JavaScript, a filled position, and a robots.txt.
`../postings/` holds a pasted posting and `extracted.json`, the model replies the
tests feed back through the fake client, keyed by job title.
