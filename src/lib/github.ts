import { z } from "zod";

export const githubRepositorySchema = z.object({
  id: z.number(),
  full_name: z.string(),
  html_url: z.string().url(),
  description: z.string().nullable(),
  language: z.string().nullable(),
  stargazers_count: z.number().int().nonnegative(),
  topics: z.array(z.string()).optional().default([]),
  updated_at: z.string(),
  default_branch: z.string(),
});

const languagesSchema = z.record(z.number().nonnegative());
const searchSchema = z.object({ items: z.array(githubRepositorySchema) });

export type GitHubRepository = z.infer<typeof githubRepositorySchema> & {
  languages: Record<string, number>;
  readmeExcerpt: string | null;
};

type GitHubResult<T> = { ok: true; data: T } | { ok: false; error: string };

function githubHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN;
  if (token && !token.includes("your-github-personal-access-token")) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function errorForStatus(status: number): string {
  if (status === 403 || status === 429) return "GitHub rate limit reached. Try again later.";
  if (status === 404) return "The public GitHub repository was not found or is inaccessible.";
  return "GitHub could not complete the request.";
}

async function githubJson(url: string): Promise<GitHubResult<unknown>> {
  try {
    const response = await fetch(url, {
      headers: githubHeaders(),
      signal: AbortSignal.timeout(10000),
      next: { revalidate: 1800 },
    });
    if (!response.ok) return { ok: false, error: errorForStatus(response.status) };
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > 1_500_000) {
      return { ok: false, error: "GitHub response was too large to review safely." };
    }
    const body = await response.text();
    if (body.length > 1_500_000) {
      return { ok: false, error: "GitHub response was too large to review safely." };
    }
    return { ok: true, data: JSON.parse(body) as unknown };
  } catch {
    return { ok: false, error: "GitHub is temporarily unavailable." };
  }
}

export function parseGitHubRepositoryUrl(value: string): { owner: string; repository: string } | null {
  try {
    const url = new URL(value);
    if (url.hostname.toLowerCase() !== "github.com") return null;
    const [owner, repository] = url.pathname.split("/").filter(Boolean);
    if (!owner || !repository || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repository)) return null;
    return { owner, repository: repository.replace(/\.git$/i, "") };
  } catch {
    return null;
  }
}

async function enrichRepository(repo: z.infer<typeof githubRepositorySchema>): Promise<GitHubRepository> {
  const apiBase = `https://api.github.com/repos/${encodeURIComponent(repo.full_name).replaceAll("%2F", "/")}`;
  const [languagesResponse, readmeResponse] = await Promise.all([
    githubJson(`${apiBase}/languages`),
    githubJson(`${apiBase}/readme`),
  ]);

  const languages = languagesResponse.ok ? languagesSchema.safeParse(languagesResponse.data) : null;
  const readme = readmeResponse.ok
    ? z.object({ content: z.string(), encoding: z.literal("base64") }).safeParse(readmeResponse.data)
    : null;
  let readmeExcerpt: string | null = null;
  if (readme?.success) {
    try {
      readmeExcerpt = Buffer.from(readme.data.content, "base64").toString("utf8").slice(0, 5000);
    } catch {
      readmeExcerpt = null;
    }
  }

  return {
    ...repo,
    topics: repo.topics ?? [],
    languages: languages?.success ? languages.data : {},
    readmeExcerpt,
  };
}

export async function getGitHubEvidence(value: string): Promise<GitHubResult<GitHubRepository>> {
  const parsed = parseGitHubRepositoryUrl(value);
  if (!parsed) return { ok: false, error: "This is not a supported public GitHub repository URL." };
  const result = await githubJson(`https://api.github.com/repos/${parsed.owner}/${parsed.repository}`);
  if (!result.ok) return result;
  const repository = githubRepositorySchema.safeParse(result.data);
  if (!repository.success) return { ok: false, error: "GitHub returned repository data in an unexpected format." };
  return { ok: true, data: await enrichRepository(repository.data) };
}

export async function searchGitHubRepositories(queries: string[]): Promise<GitHubResult<GitHubRepository[]>> {
  const uniqueQueries = Array.from(new Set(queries.map((query) => query.trim()).filter(Boolean))).slice(0, 5);
  if (!uniqueQueries.length) return { ok: false, error: "No valid GitHub search criteria were provided." };

  const results = await Promise.all(uniqueQueries.map(async (query) => {
    const url = new URL("https://api.github.com/search/repositories");
    url.searchParams.set("q", query);
    url.searchParams.set("per_page", "5");
    url.searchParams.set("sort", "stars");
    url.searchParams.set("order", "desc");
    const response = await githubJson(url.toString());
    if (!response.ok) return response;
    const parsed = searchSchema.safeParse(response.data);
    return parsed.success
      ? { ok: true as const, data: parsed.data.items }
      : { ok: false as const, error: "GitHub returned search results in an unexpected format." };
  }));

  const failure = results.find((result) => !result.ok);
  if (failure) return failure;
  const repositories = new Map<number, z.infer<typeof githubRepositorySchema>>();
  for (const result of results) {
    if (result.ok) for (const repository of result.data) repositories.set(repository.id, repository);
  }
  const enriched = await Promise.all(Array.from(repositories.values()).slice(0, 8).map(enrichRepository));
  return { ok: true, data: enriched };
}
