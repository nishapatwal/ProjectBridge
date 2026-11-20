import { BRIEF_FIELDS } from "./schema";

function lines(value: FormDataEntryValue | null, splitCommas = false): string[] {
  const pattern = splitCommas ? /[\n,]+/ : /\n/;
  return String(value ?? "")
    .split(pattern)
    .map((item) => item.trim())
    .filter(Boolean);
}

function nullableText(value: FormDataEntryValue | null): string | null {
  const text = String(value ?? "").trim();
  return text ? text : null;
}

// Builds an unvalidated brief object from the review form. Validate with briefSchema.
export function briefCandidateFromForm(formData: FormData): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of BRIEF_FIELDS) {
    const raw = formData.get(field.key);
    if (field.kind === "list") {
      result[field.key] = lines(raw, field.key === "keywords");
    } else if (field.kind === "text" && ["domain", "budget", "timeline"].includes(field.key)) {
      result[field.key] = nullableText(raw);
    } else if (field.kind === "date") {
      result[field.key] = nullableText(raw);
    } else {
      result[field.key] = String(raw ?? "").trim();
    }
  }
  return result;
}

// Key-sorted JSON so comparisons ignore the key order that Postgres jsonb changes.
export function stableJson(value: Record<string, unknown>): string {
  return JSON.stringify(value, Object.keys(value).sort());
}