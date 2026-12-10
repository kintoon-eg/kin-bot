// ".جيتهاب owner/repo": a public repository downloaded as a zip and sent back as
// a file. GitHub's codeload host serves the archive without an API key.

import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const MAX_ZIP_BYTES = 40 * 1024 * 1024;

export function parseRepo(text) {
  const match = String(text || '')
    .trim()
    .match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

// GitHub's codeload host is case sensitive and needs the real default branch, so
// the repo is resolved through the public API first. That API allows 60 calls an
// hour per address without a token, which is plenty for a chat command, and if
// it is unavailable the archive is tried with the usual branch names.
export async function resolveRepo({ owner, repo, fetchImpl = fetch }) {
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'kinbot' },
    });
    if (res.ok) {
      const json = await res.json();
      return {
        fullName: json.full_name || `${owner}/${repo}`,
        branch: json.default_branch || 'main',
      };
    }
  } catch {
    // fall through to the guesses
  }
  return { fullName: `${owner}/${repo}`, branch: 'main' };
}

export async function downloadRepoZip({ owner, repo, fetchImpl = fetch, maxBytes = MAX_ZIP_BYTES }) {
  const resolved = await resolveRepo({ owner, repo, fetchImpl });
  let res = null;
  let lastStatus = 0;
  const branches = [resolved.branch, 'main', 'master'].filter(
    (branch, index, all) => branch && all.indexOf(branch) === index,
  );
  for (const branch of branches) {
    const url = `https://codeload.github.com/${resolved.fullName}/zip/refs/heads/${encodeURIComponent(branch)}`;
    res = await fetchImpl(url, { redirect: 'follow' });
    if (res.ok) break;
    lastStatus = res.status;
  }
  if (!res || !res.ok) {
    const err = new Error(`github ${lastStatus || 'failed'}`);
    err.status = lastStatus === 404 ? 404 : 0;
    throw err;
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'kinbot-gh-'));
  const filePath = path.join(dir, `${resolved.fullName.split('/')[1] || repo}.zip`);
  const out = createWriteStream(filePath);

  let total = 0;
  try {
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > maxBytes) {
        throw new Error('zip too large');
      }
      out.write(chunk);
    }
  } finally {
    await new Promise((resolve) => out.end(resolve));
  }

  const info = await stat(filePath);
  return {
    filePath,
    sizeBytes: info.size,
    fileName: `${resolved.fullName.split('/')[1] || repo}.zip`,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}
