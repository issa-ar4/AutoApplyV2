# Ranking fixtures

`rubrics.json` holds hand-written model replies to the rank prompt, keyed by job
title, scoring the invented Robin Vale resume (`../resumes/robin-vale.extracted.json`)
against the invented postings in `../postings/extracted.json`. "Production
Planner" is a posting the ranking test adds itself; its reply also carries a
`relevance` field the model must not set, which the app ignores.
