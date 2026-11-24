import { z } from "zod";

export function splitList(value: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of value.split(/[\n,;]+/)) {
    const item = raw.trim();
    if (item && !seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase());
      items.push(item);
    }
  }
  return items;
}

const optionalLink = (pattern: RegExp, message: string) =>
  z.string().trim().max(300).refine((value) => value === "" || pattern.test(value), message);

export const studentProjectSchema = z
  .object({
    title: z.string().trim().min(3, "Title needs at least 3 characters").max(150),
    summary: z.string().trim().min(10, "Summary needs at least 10 characters").max(1000),
    domain: z.string().trim().max(150),
    technologies: z.string().trim().min(1, "List at least one technology").max(500),
    capabilities: z.string().trim().max(1000),
    maturity: z.enum(["idea", "prototype", "functional_mvp", "tested", "deployed"]),
    availability: z.enum(["available", "limited", "unavailable", "unknown"]),
    availableFrom: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date").or(z.literal("")),
    completedDeliveries: z.string().trim().regex(/^\d{1,2}$/, "Use a whole number").or(z.literal("")),
    githubUrl: optionalLink(
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/,
      "Use a GitHub link like https://github.com/name/repository",
    ),
    demoUrl: optionalLink(/^https?:\/\/\S+$/, "Use a full link starting with http:// or https://"),
  })
  .refine((data) => data.githubUrl !== "" || data.demoUrl !== "", {
    message: "Add a GitHub repository link or a live demo link so your project can be reviewed.",
    path: ["githubUrl"],
  });

export type StudentProjectInput = z.infer<typeof studentProjectSchema>;