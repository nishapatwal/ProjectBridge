import { z } from "zod";

export const requestDecisionSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["approved", "rejected", "revision_requested", "feedback"]),
  feedback: z.string().trim().max(2000).optional().default(""),
}).refine((input) => input.decision === "approved" || input.feedback.length >= 10, {
  message: "Provide at least 10 characters of feedback for this decision.",
  path: ["feedback"],
});
