"use server";

import { requireRole } from "@/lib/auth";
import { suggestFromGitHub, type GitHubSuggestion } from "@/lib/github-suggest";

export async function suggestFromGitHubAction(url: string): Promise<GitHubSuggestion> {
  await requireRole("student");
  if (typeof url !== "string" || url.length > 300) {
    return { ok: false, error: "Use a GitHub link like https://github.com/name/repository." };
  }
  return suggestFromGitHub(url);
}
