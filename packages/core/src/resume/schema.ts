import { z } from 'zod';

/**
 * The master resume: everything the user has done, as structured data.
 * Every bullet and entry has a stable ID. Tailoring cites the IDs of the master
 * bullets each output line came from, and the fabrication check compares against them.
 */

const text = z.string().trim();
const optionalText = z.string().trim().optional();

export const bulletSchema = z.object({ id: z.string(), text: text.min(1) });

export const linkSchema = z.object({ label: text.min(1), url: text.min(1) });

export const contactSchema = z.object({
  name: text.min(1),
  email: optionalText,
  phone: optionalText,
  location: optionalText,
  links: z.array(linkSchema).default([]),
});

export const experienceSchema = z.object({
  id: z.string(),
  employer: text.min(1),
  title: text.min(1),
  location: optionalText,
  /** Dates are kept as written ("May 2025", "2024-09", "Present"). */
  start: optionalText,
  end: optionalText,
  bullets: z.array(bulletSchema).default([]),
});

export const educationSchema = z.object({
  id: z.string(),
  institution: text.min(1),
  degree: optionalText,
  field: optionalText,
  location: optionalText,
  start: optionalText,
  end: optionalText,
  bullets: z.array(bulletSchema).default([]),
});

export const projectSchema = z.object({
  id: z.string(),
  name: text.min(1),
  role: optionalText,
  link: optionalText,
  start: optionalText,
  end: optionalText,
  bullets: z.array(bulletSchema).default([]),
});

export const skillGroupSchema = z.object({
  id: z.string(),
  category: optionalText,
  items: z.array(text.min(1)).default([]),
});

export const certificationSchema = z.object({
  id: z.string(),
  name: text.min(1),
  issuer: optionalText,
  date: optionalText,
});

export const masterResumeSchema = z.object({
  contact: contactSchema,
  summary: optionalText,
  experience: z.array(experienceSchema).default([]),
  education: z.array(educationSchema).default([]),
  projects: z.array(projectSchema).default([]),
  skills: z.array(skillGroupSchema).default([]),
  certifications: z.array(certificationSchema).default([]),
  /** Awards, volunteering, languages: anything that doesn't fit above. */
  other: z.array(bulletSchema).default([]),
});

export type Bullet = z.infer<typeof bulletSchema>;
export type ExperienceEntry = z.infer<typeof experienceSchema>;
export type EducationEntry = z.infer<typeof educationSchema>;
export type ProjectEntry = z.infer<typeof projectSchema>;
export type SkillGroup = z.infer<typeof skillGroupSchema>;
export type Certification = z.infer<typeof certificationSchema>;
export type MasterResume = z.infer<typeof masterResumeSchema>;

/**
 * What the model returns: the same shape without IDs. Code assigns IDs, so the
 * model can never invent or reuse one. Bullets are plain strings.
 */
const bulletsOut = z.array(text.min(1)).default([]);

export const extractedResumeSchema = z.object({
  contact: contactSchema,
  summary: optionalText,
  experience: z
    .array(experienceSchema.omit({ id: true, bullets: true }).extend({ bullets: bulletsOut }))
    .default([]),
  education: z
    .array(educationSchema.omit({ id: true, bullets: true }).extend({ bullets: bulletsOut }))
    .default([]),
  projects: z
    .array(projectSchema.omit({ id: true, bullets: true }).extend({ bullets: bulletsOut }))
    .default([]),
  skills: z.array(skillGroupSchema.omit({ id: true })).default([]),
  certifications: z.array(certificationSchema.omit({ id: true })).default([]),
  other: bulletsOut,
});

export type ExtractedResume = z.infer<typeof extractedResumeSchema>;
