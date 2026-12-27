# Tailoring fixtures

Hand-written model replies to the tailor prompt, for the invented Robin Vale
resume (`../resumes/robin-vale.extracted.json`) and the Northwind Robotics data
analyst posting. The bullet and entry IDs are the ones the app assigns to that
resume, so a change to how IDs are made shows up here.

- `northwind-analyst.output.json`: a faithful tailoring. It selects, reorders,
  rewords and trims, and every number matches the master.
- `made-up-metric.output.json`: the same reply with two lines that aren't true.
  One turns "6 hours to 45 minutes" into "by 80%", and one claims Tableau
  dashboards. The fabrication check must flag both and block Apply.
