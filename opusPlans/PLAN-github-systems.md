# PLAN: GitHub connection and systems

## Goal

Connect PPM to your GitHub account, list the **personal** repositories you can reach (ones you own, and ones a
user has made you a collaborator on), and let you turn chosen repos into **systems** of a space. **Organisation
repositories are out of scope:** PPM never lists them, never clones them and never calls the GitHub API for them
(see "No organisation repos" below). Each system then needs three things before
an agent ticket can run on it:

1. a local clone,
2. registration as a worca project,
3. a health status saying whether an agent ticket can run on it, and if not, why.

## Why now

The workflow engine's `mark_ready` guard for agent tickets needs a "worca-ready" system. The bridge (plan 7) needs a
local path, a worca project and a GitHub client that can read PR state. Doing GitHub and the local repos as their own
plan keeps the bridge plan about runs only.

## Depends on

PLAN-app-foundation (`env/tools.ts` resolves `gh`, `git` and `worca`) and PLAN-ticket-workflow-engine (its
migration creates the minimal `systems` table this plan extends).

## Files to create or change

```
src/main/github/token.ts         # getToken(): 1) `gh auth token`  2) PAT from safeStorage ; never cached in the renderer
src/main/github/client.ts        # Octokit + @octokit/plugin-throttling + retry; ETag cache for GETs
src/main/github/repos.ts         # listAllRepos(), refreshRepoCache(), getRepo() ; user-owned repos only
src/main/github/pulls.ts         # findPullByHead, getPull, getMergeReadiness, markReadyForReview, mergePull — used by plan 7
src/main/systems/git.ts          # spawn helpers: clone (with progress), originUrl, hasCommits, setGhDefault
src/main/systems/service.ts      # addSystem, removeSystem, cloneSystem, registerInWorca, checkHealth
src/main/worca/cli.ts            # runWorca(args, { cwd, json }) — shared with plan 7; passes WORCA_HOME through
src/main/db/migrations/0003_github.sql
src/main/ipc/handlers/github.ts  src/main/ipc/handlers/systems.ts
src/shared/api.ts                # + github.status, github.setPat, github.repos.list/refresh,
                                 #   systems.add/remove/clone/health ; events systems.changed (with clone progress)
src/renderer/features/settings/SettingsPage.tsx
src/renderer/features/settings/GitHubConnect.tsx
src/renderer/features/settings/SystemsPage.tsx   # repo picker (search, owner filter), per-system health badges
```

### Schema (0003_github.sql)

```sql
CREATE TABLE github_repos (           -- cache of what the token can see
  id INTEGER PRIMARY KEY,             -- GitHub repo id (stable across renames)
  full_name TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL,
  private INTEGER NOT NULL, fork INTEGER NOT NULL, archived INTEGER NOT NULL,
  default_branch TEXT, size_kb INTEGER, can_push INTEGER NOT NULL,
  html_url TEXT NOT NULL, pushed_at TEXT, fetched_at TEXT NOT NULL,
  parent_full_name TEXT               -- forks: the parent, filled in by GET /repos/{o}/{r} when added (a label only)
);                                    -- owner.type is always User: organisation repos never get here
ALTER TABLE systems ADD COLUMN github_repo_id INTEGER;
ALTER TABLE systems ADD COLUMN full_name TEXT;            -- last known owner/repo
ALTER TABLE systems ADD COLUMN local_path TEXT;
ALTER TABLE systems ADD COLUMN clone_state TEXT NOT NULL DEFAULT 'none';  -- none|cloning|ready|error
ALTER TABLE systems ADD COLUMN worca_project_name TEXT;
ALTER TABLE systems ADD COLUMN health_json TEXT NOT NULL DEFAULT '{}';    -- { ready: bool, reasons: [code] }
CREATE UNIQUE INDEX systems_repo_per_space ON systems(space_id, github_repo_id);
```

## Implementation order

1. **Token**:
   - `token.ts` first tries `gh auth token --hostname github.com`. worca already needs `gh` to open PRs, so this keeps
     one sign-in for both.
   - Fallback: a pasted PAT, encrypted with Electron `safeStorage`. Before storing, require
     `safeStorage.isEncryptionAvailable()`. On Linux, refuse if `getSelectedStorageBackend()` is `basic_text`, and say
     why.
   - Read the token per request batch. Never send it to the renderer or write it to logs.
2. **`github.status`**: user login, token source (gh / PAT) and scopes (`x-oauth-scopes` header). Also
   `gh auth status` for git operations.
3. **Repo listing**:
   - `octokit.paginate('GET /user/repos', { affiliation: 'owner,collaborator', per_page: 100, sort: 'pushed' })`.
     No `organization_member`, and no `GET /user/orgs`.
   - `collaborator` can still return a repo owned by an organisation (you were added to it as an outside
     collaborator), so keep only repos whose `owner.type` is `User`. Drop the rest before they reach the cache.
   - Upsert into `github_repos` by **id**. A repo that is no longer returned is deleted from the cache.
   - Send `If-None-Match` with stored ETags: a 304 doesn't count against the rate limit.
4. **Systems page**:
   - Lists the cached repos with search and owner filter. Archived repos are hidden behind a toggle and can't be added.
   - "Add to space" creates a system row: `name` = repo name, or `owner/repo` when the name already exists in the
     space.
5. **Find or clone the local copy** (`cloneSystem`):
   - a. **Reuse what worca already knows.** Run `worca list` (or read `GET /api/projects` if the server is up) and
     match each project's `git remote get-url origin` against the repo, ignoring the difference between https and ssh
     URLs. If one matches, use it and skip the clone. Also offer "Use an existing folder…" with the same check.
   - b. **Otherwise** clone into `<reposRoot>/<owner>/<repo>`. `reposRoot` is a setting; default
     `~/PPM/repos`, from `app.getPath('home')`. Use `gh repo clone owner/repo <path> -- --progress` so private repos use
     gh's credentials. Stream the progress percentage to the renderer. Clones can be cancelled (kill the child, delete
     the partial folder).
   - c. **After cloning:**
     - Run `gh repo set-default owner/repo` in the clone (see the fork edge case).
     - Make sure `gh auth setup-git` has run once, so worca's `git push` over https uses the same credentials.
6. **Register in worca** (`registerInWorca`):
   - `worca add --path <localPath> --name <unique name>`, with name = `owner-repo` (worca refuses duplicate names,
     ignoring case).
   - If `worca list` already has that exact path (step 5a found it), skip `add` and reuse its name. Store the name in
     `worca_project_name`.
   - Verify with `worca list` afterwards.
7. **Health** (`checkHealth`). Return `{ ready, reasons[] }` with stable codes the engine guard and the UI both use:

   | Code | Meaning |
   |---|---|
   | `NOT_CLONED` | no local copy yet |
   | `PATH_MISSING` | the stored folder is gone |
   | `ORIGIN_MISMATCH` | the folder's origin is a different repo |
   | `EMPTY_REPO` | no commits (`git rev-parse HEAD` fails) |
   | `NO_PUSH` | `can_push` = 0 |
   | `ARCHIVED` | the repo is archived |
   | `NOT_IN_WORCA` | not registered as a worca project |
   | `GH_NOT_AUTHED` | `gh auth status` fails |

   Run it on app start, after clone or registration, and when the Systems page opens. Write `health_json` and emit
   `systems.changed`.
8. **Guard**: plan 3's `agentRouteReady(system)` becomes `system.health.ready === true`. The refusal reason shown on
   the dimmed Ready column is the first health reason, translated.
9. **`pulls.ts`** for plan 7:
   - `findPullByHead(owner, repo, branch)` calls `GET /repos/{o}/{r}/pulls?head={owner}:{branch}&state=all` and returns
     the newest.
   - `getPull` returns `{ state, merged, draft, html_url, number, head.ref, head.sha, additions, deletions,
     changed_files }`.
   - `getMergeReadiness(owner, repo, number)` returns `{ canMerge, reasons[], allowedMethods[] }`. It reads:
     - `mergeable` and `mergeable_state` from `getPull`. GitHub computes these lazily: a first read can return `null`,
       so re-read after 2 s, at most 3 times, before showing "Checking…";
     - the check runs for `head.sha`;
     - the repo's `allow_merge_commit` / `allow_squash_merge` / `allow_rebase_merge`.

     Reason codes: `DRAFT`, `CONFLICTS`, `CHECKS_FAILING`, `CHECKS_PENDING`, `BLOCKED_BY_PROTECTION`,
     `NOT_MERGEABLE_YET`.
   - `markReadyForReview(prNodeId)`: GraphQL mutation `markPullRequestReadyForReview`. REST can't take a PR out of
     draft.
   - `mergePull(owner, repo, number, { method, sha })` calls `PUT /repos/{o}/{r}/pulls/{n}/merge` with `sha` = the
     head you reviewed, so a commit pushed after you looked makes GitHub refuse (409) instead of merging unseen code.
     Optionally delete the head branch afterwards (`DELETE /git/refs/heads/{branch}`, setting
     "Delete branch after merge", default on).

## No organisation repos

This project may not access organisation repositories in any way. PPM enforces that in main, not just in the UI:

- The listing asks only for `owner,collaborator` and drops every repo whose `owner.type` is not `User`.
- `systems.add` takes a GitHub repo id and accepts only an id that is in the (user-only) cache.
- Every repo-scoped GitHub call (`/repos/{owner}/{repo}/…`, used by `pulls.ts`) first checks that `owner/repo` is a
  cached personal repo, and refuses with `ORG_REPO` otherwise. So a stale system, a typo or a fork's parent can't
  reach an organisation repo through PPM either.
- Step 5a only reuses a worca project whose `origin` matches a cached personal repo.

## Edge cases found while exploring

- **"All my repos" is not always what the API returns.** Pass `affiliation` explicitly so the list doesn't depend on
  the API's default, and paginate: `gh repo list` alone only shows your own repos. A **fine-grained PAT** only covers
  one owner, so repos you collaborate on may be missing with one; say so next to the token source.
- **Forks can open PRs against the parent.** `gh repo clone` of a fork adds an `upstream` remote, and `gh pr create`
  without `--repo` prefers a remote named `upstream`. worca's own code warns about exactly this
  (`src/core/git-info.mjs`, `ghCreatePr`) and passes `--repo` when it can work out the base repo. Don't rely on
  that: set `gh repo set-default owner/repo` in every clone (step 5c), show "fork of …" on the system, and test it
  (acceptance below).
- **worca project names must be unique, case-insensitively.** `insertProject` throws `a project named "…" already
  exists`. Two repos both called `api` in different orgs collide if you use the bare repo name.
- **`reposRoot` must not be inside a git work tree.** worca refuses to register a folder nested in another repository
  (`NESTED_IN_REPO`). A dotfiles-managed home directory, or `reposRoot` pointed inside the `ppm` dev checkout, breaks
  every registration. Check this when the setting is saved (`git -C <reposRoot> rev-parse --is-inside-work-tree` must
  fail).
- **worca's project key comes from the repository folder** (`<basename>-<sha1(canonical root)>`). Worktrees of one
  clone share a key, but **two separate clones of the same GitHub repo are two unrelated worca projects** with split
  run history. worca won't stop you, so PPM must: step 5a looks for an existing registration of the same `origin`
  before cloning.
- **Renames and transfers**: key everything on the GitHub repo **id**. `full_name` is only a label, and `origin` URLs
  keep working through GitHub's redirect, so treat a full_name change as an update, not a new repo.
- **Empty repos** have a `default_branch` in the API but no commits. worca can't branch from nothing, so mark them
  `EMPTY_REPO`.
- **Read-only access** (`permissions.push` false): the agent can do the work but can't push or open a PR. Mark `NO_PUSH`
  rather than letting a run fail at the end.
- **Never touch the working tree of a folder you didn't clone.** worca works in its own worktrees, so PPM only reads
  `origin` and `HEAD` there. Never `pull`, `checkout` or `reset` a folder you reused.
- **Rate limits**: 5,000 requests/hour for a user token, plus secondary limits on bursts. Use the throttling plugin.
  On 403/429, read `x-ratelimit-reset` and show "GitHub limit, retrying at hh:mm". Don't loop.
- **You can't approve your own PR.** worca opens PRs as you (through `gh`). On a repo whose branch protection requires
  an approving review, GitHub blocks the merge, and GitHub also refuses a review from the PR author. PPM must show
  `BLOCKED_BY_PROTECTION` with that explanation and a link to the PR, and never try an admin bypass.
- **Merge methods differ per repo.** Some repos allow only squash, others only merge commits. Offer only the methods
  the repo allows, default to squash when allowed, and remember the last choice per system.
- **gh is missing or not signed in** (common when the app starts from Finder before the PATH fix): show the exact
  command to run (`gh auth login`) instead of a generic error.

## Acceptance criteria

- [ ] With `gh` signed in, Settings › GitHub shows your login and "token from GitHub CLI", without you pasting
      anything.
- [ ] The repo count in PPM equals `gh api --paginate '/user/repos?affiliation=owner,collaborator&per_page=100' --jq '.[] | select(.owner.type == "User") | .id' | wc -l`.
- [ ] No organisation repo appears in PPM, and no request PPM makes names one (check the log).
- [ ] A second refresh within a minute is answered from ETags. Check in the log that the requests got 304.
- [ ] Adding a private repo clones it with visible progress, registers it (`worca list` shows `owner-repo`), and its
      health becomes ready. The same works with the app started from Finder/Dock on macOS.
- [ ] Adding a repo that worca already had registered reuses that folder and does not clone again.
- [ ] Adding a fork shows "fork of …", and `gh repo view --json nameWithOwner` inside the clone prints your fork, not
      the parent.
- [ ] An empty repo and a read-only repo show `EMPTY_REPO` / `NO_PUSH`, and their agent tickets can't be marked ready.
      The dimmed Ready column says why.
- [ ] No token appears in the renderer (search DevTools memory/heap for `gho_` / `ghp_`), in logs or in the DB.
- [ ] Against a throwaway repo, `pulls.test.ts` (an integration test, skipped without a token) shows:
      - draft → `markReadyForReview` → mergeable;
      - `mergePull` with a stale `sha` → refused;
      - with the right `sha` → merged, and the branch is deleted when the setting is on.
