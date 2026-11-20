import { z } from "zod";

export const INTENDED_USES = ["experiment", "pilot", "production", "unknown"] as const;

const listItem = z.string().trim().min(1).max(1000);
const list = z.array(listItem).max(30);

export const briefSchema = z.object({
  title: z.string().trim().min(3).max(200),
  problemSummary: z.string().trim().min(10).max(3000),
  domain: z.string().trim().max(300).nullable(),
  targetUsers: list,
  businessGoals: list,
  functionalRequirements: list,
  nonFunctionalRequirements: list,
  constraints: list,
  requiredTechnologies: list,
  preferredTechnologies: list,
  integrations: list,
  budget: z.string().trim().max(300).nullable(),
  timeline: z.string().trim().max(300).nullable(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  intendedUse: z.enum(INTENDED_USES),
  successCriteria: list,
  assumptions: list,
  missingInformation: list,
  clarificationQuestions: list,
  acceptanceCriteria: list,
  risks: list,
  keywords: z.array(z.string().trim().min(1).max(60)).max(20),
});

export type Brief = z.infer<typeof briefSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : undefined));

export const intakeSchema = z.object({
  title: z.string().trim().min(5, "Title needs at least 5 characters").max(150),
  organizationName: z.string().trim().min(2, "Organization name is required").max(150),
  industry: optionalText(150),
  problem: z.string().trim().min(20, "Describe the problem in at least 20 characters").max(5000),
  desiredOutcome: optionalText(2000),
  usersAffected: optionalText(1000),
  successCriteria: optionalText(2000),
  deadline: optionalText(10).refine(
    (value) => value === undefined || /^\d{4}-\d{2}-\d{2}$/.test(value),
    "Use a valid date",
  ),
  budget: optionalText(200),
  technologies: optionalText(500),
  integrations: optionalText(1000),
  securityNotes: optionalText(1000),
  intendedUse: z.enum(INTENDED_USES),
});

export type Intake = z.infer<typeof intakeSchema>;

export type BriefFieldKind = "text" | "area" | "list" | "date" | "intendedUse";

export const BRIEF_FIELDS: { key: keyof Brief; label: string; kind: BriefFieldKind; hint?: string }[] = [
  { key: "title", label: "Project title", kind: "text" },
  { key: "problemSummary", label: "Problem summary", kind: "area" },
  { key: "domain", label: "Business domain", kind: "text" },
  { key: "targetUsers", label: "Target users", kind: "list", hint: "One per line" },
  { key: "businessGoals", label: "Business goals", kind: "list", hint: "One per line" },
  { key: "functionalRequirements", label: "Functional requirements", kind: "list", hint: "One per line" },
  { key: "nonFunctionalRequirements", label: "Non-functional requirements", kind: "list", hint: "One per line" },
  { key: "constraints", label: "Constraints", kind: "list", hint: "One per line" },
  { key: "requiredTechnologies", label: "Required technologies", kind: "list", hint: "One per line. Only what the client requires." },
  { key: "preferredTechnologies", label: "Preferred technologies", kind: "list", hint: "One per line" },
  { key: "integrations", label: "Integrations", kind: "list", hint: "One per line" },
  { key: "budget", label: "Budget", kind: "text", hint: "Leave empty if unknown" },
  { key: "timeline", label: "Timeline", kind: "text", hint: "Leave empty if unknown" },
  { key: "deadline", label: "Deadline", kind: "date", hint: "Used to check team availability" },
  { key: "intendedUse", label: "Intended use", kind: "intendedUse", hint: "Used to judge project maturity" },
  { key: "successCriteria", label: "Measurable success criteria", kind: "list", hint: "One per line" },
  { key: "assumptions", label: "Assumptions", kind: "list", hint: "One per line" },
  { key: "missingInformation", label: "Missing information", kind: "list", hint: "One per line" },
  { key: "clarificationQuestions", label: "Clarification questions", kind: "list", hint: "One per line" },
  { key: "acceptanceCriteria", label: "Acceptance criteria", kind: "list", hint: "One per line" },
  { key: "risks", label: "Risks and dependencies", kind: "list", hint: "One per line" },
  { key: "keywords", label: "Problem keywords", kind: "list", hint: "One per line. Used for domain matching." },
];