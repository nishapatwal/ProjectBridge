"use client";

import { useState } from "react";
import { suggestFromGitHubAction } from "@/app/(dashboard)/student/projects/github-actions";
import { ui } from "@/lib/ui";

type Status = { tone: "info" | "error"; text: string } | null;
type FieldElement = HTMLInputElement | HTMLTextAreaElement;

function field(id: string): FieldElement | null {
  return document.getElementById(id) as FieldElement | null;
}

function parseList(value: string): string[] {
  return value.split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);
}

function mergeList(id: string, additions: string[]) {
  const element = field(id);
  if (!element) return;
  const items = parseList(element.value);
  const seen = new Set(items.map((item) => item.toLowerCase()));
  for (const addition of additions) {
    if (!seen.has(addition.toLowerCase())) {
      seen.add(addition.toLowerCase());
      items.push(addition);
    }
  }
  element.value = items.join(", ");
}

export function GitHubSuggest() {
  const [status, setStatus] = useState<Status>(null);
  const [pending, setPending] = useState(false);

  async function fetchSuggestions() {
    const url = field("githubUrl")?.value.trim() ?? "";
    if (!url) {
      setStatus({ tone: "error", text: "Paste your GitHub repository link above first." });
      return;
    }
    setPending(true);
    setStatus(null);
    try {
      const result = await suggestFromGitHubAction(url);
      if (!result.ok) {
        setStatus({ tone: "error", text: result.error });
        return;
      }

      mergeList("technologies", result.technologies);
      mergeList("capabilities", result.capabilities);

      const domain = field("domain");
      if (domain && !domain.value.trim() && result.domain) domain.value = result.domain;

      const summary = field("summary");
      if (summary && !summary.value.trim() && result.description && result.description.length >= 10) {
        summary.value = result.description;
      }

      const flag = field("githubSuggested");
      if (flag) flag.value = "1";

      setStatus({
        tone: "info",
        text:
          result.source === "ai"
            ? `Added suggestions from ${result.repository}. Review and edit them before saving. They come from public GitHub data and stay marked as unverified.`
            : `${result.aiError ?? "Gemini analysis is unavailable."} GitHub languages and topics were still added. Review them before saving; they stay marked as unverified.`,
      });
    } catch {
      setStatus({ tone: "error", text: "Could not read the repository right now. You can fill the fields in by hand." });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={fetchSuggestions} disabled={pending} className={ui.secondaryButton}>
        {pending ? "Reading repository..." : "Fetch details from GitHub"}
      </button>
      <p className={ui.hint}>Works with public repositories. Your own edits are kept.</p>
      <div aria-live="polite">
        {status && <p className={status.tone === "error" ? ui.error : ui.notice}>{status.text}</p>}
      </div>
    </div>
  );
}
