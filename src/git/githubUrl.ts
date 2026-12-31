export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
  ref?: string;
  canonicalUrl: string;
}

const OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_REGEX = /^[A-Za-z0-9._-]{1,100}$/;
const REF_REGEX = /^[A-Za-z0-9._/-]{1,200}$/;

const RESERVED_OWNERS = new Set([
  "settings",
  "marketplace",
  "explore",
  "topics",
  "trending",
  "notifications",
  "issues",
  "pulls",
  "login",
  "signup",
  "pricing",
  "features",
  "about",
  "orgs",
  "search",
  "new",
]);

export function parseGitHubUrl(rawInput: string): ParsedGitHubRepo | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 300 || /\s/.test(trimmed)) {
    return null;
  }

  let candidate = trimmed;
  if (/^(?:www\.)?github\.com\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (!/^https:\/\//i.test(candidate)) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  if (url.protocol !== "https:") {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    return null;
  }

  if (url.username || url.password || url.port) {
    return null;
  }

  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((seg) => decodeURIComponent(seg));

  if (segments.length < 2) {
    return null;
  }

  const owner = segments[0];
  let repo = segments[1].replace(/\.git$/i, "");

  if (
    !OWNER_REGEX.test(owner) ||
    RESERVED_OWNERS.has(owner.toLowerCase()) ||
    !REPO_REGEX.test(repo) ||
    repo === "." ||
    repo === ".."
  ) {
    return null;
  }

  let ref: string | undefined;
  if (segments.length > 2) {
    if (segments[2] === "tree" && segments.length >= 4) {
      const candidateRef = segments.slice(3).join("/");
      if (
        !REF_REGEX.test(candidateRef) ||
        candidateRef.includes("..") ||
        candidateRef.startsWith("/")
      ) {
        return null;
      }
      ref = candidateRef;
    } else {
      return null;
    }
  }

  // Reject unexpected repo-name punctuation.
  repo = repo.replace(/\/+$/, "");

  return {
    owner,
    repo,
    ref,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  };
}

export function isGitHubUrlLike(rawInput: string): boolean {
  const trimmed = rawInput.trim();
  return (
    /^https?:\/\/(?:www\.)?github\.com\//i.test(trimmed) ||
    /^(?:www\.)?github\.com\//i.test(trimmed)
  );
}
