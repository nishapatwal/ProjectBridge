import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { suggestFromGitHub } from "../src/lib/github-suggest";

const originalFetch = global.fetch;
const originalApiKey = process.env.GEMINI_API_KEY;

function repositoryResponse() {
  return {
    id: 1,
    full_name: "student/inventory-app",
    html_url: "https://github.com/student/inventory-app",
    description: "Inventory tracking for small shops.",
    language: "TypeScript",
    stargazers_count: 2,
    topics: ["inventory-management", "small-business"],
    updated_at: "2026-11-20T00:00:00Z",
    default_branch: "main",
  };
}

function githubResponse(url: string): Response {
  if (url.endsWith("/languages")) {
    return Response.json({ TypeScript: 12000, SQL: 2200 });
  }
  if (url.endsWith("/readme")) {
    return Response.json({
      content: Buffer.from("# Inventory App\nTrack stock and receive low-stock alerts.").toString("base64"),
      encoding: "base64",
    });
  }
  return Response.json(repositoryResponse());
}

afterEach(() => {
  global.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalApiKey;
});

describe("Student GitHub project suggestions", () => {
  it("uses current Gemini with full repository evidence and reads the non-thought response part", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-a-secret";
    let modelUrl = "";
    let prompt = "";
    global.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("generateContent")) {
        modelUrl = url;
        const body = JSON.parse(String(init?.body));
        prompt = body.contents[0].parts[0].text;
        return Response.json({ candidates: [{ content: { parts: [
          { text: "private reasoning should be ignored", thought: true },
          { text: JSON.stringify({
            domain: "retail",
            technologies: ["Next.js", "PostgreSQL"],
            capabilities: ["inventory tracking", "low-stock alerts"],
          }) },
        ] } }] });
      }
      return githubResponse(url);
    };

    const result = await suggestFromGitHub("https://github.com/student/inventory-app");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.source, "ai");
    assert.equal(modelUrl.includes("gemini-3.5-flash-lite:generateContent"), true);
    assert.match(prompt, /Track stock and receive low-stock alerts/);
    assert.match(prompt, /TypeScript/);
    assert.match(prompt, /inventory-management/);
    assert.deepEqual(result.technologies, ["TypeScript", "SQL", "Next.js", "PostgreSQL"]);
    assert.deepEqual(result.capabilities, ["inventory tracking", "low-stock alerts"]);
  });

  it("preserves GitHub metadata and reports a safe AI failure after retrying unavailable AI", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-a-secret";
    let aiRequests = 0;
    global.fetch = async (input) => {
      const url = String(input);
      if (url.includes("generateContent")) {
        aiRequests += 1;
        return new Response("unavailable", { status: 503 });
      }
      if (url.endsWith("/languages")) return new Response("unavailable", { status: 403 });
      return githubResponse(url);
    };

    const result = await suggestFromGitHub("https://github.com/student/inventory-app");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.source, "github");
    assert.equal(result.aiError, "Gemini is temporarily unavailable.");
    assert.equal(aiRequests, 3);
    assert.deepEqual(result.technologies, ["TypeScript"]);
    assert.deepEqual(result.capabilities, ["inventory management", "small business"]);
    assert.equal(result.description, "Inventory tracking for small shops.");
  });
});
