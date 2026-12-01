---
name: create-pr
description: Create a GitHub Pull Request from local changes using a Gitflow branch and Conventional Commit messages. Use whenever the user wants to open, raise, submit or create a PR, push their work for review, or commit and publish changes.
---

Take the user's local changes all the way to an open Pull Request on GitHub, using the `git` and `gh` CLIs. Follow every step in order and stop to ask the user only when a decision is genuinely theirs (see **Ask, don't guess**).

## 1. Inspect the current state

Run these and read the output before doing anything else:

```bash
git --no-pager status --short
git --no-pager branch --show-current
git --no-pager diff --stat
git --no-pager diff --staged --stat
git --no-pager log --oneline -10
gh auth status
```

- If there are no changes and no unpushed commits, tell the user there is nothing to raise and stop.
- If `gh` is not authenticated, tell the user to run `gh auth login` and stop.
- Never stage or commit secrets, `.env` files, credentials, or build artefacts. If any appear in the diff, flag them to the user and leave them out.

## 2. Pick the base branch and create a Gitflow branch

### Base branch

| Branch type | Branches from | PR targets |
| ----------- | ------------- | ---------- |
| `feature/`  | `develop`     | `develop`  |
| `bugfix/`   | `develop`     | `develop`  |
| `release/`  | `develop`     | `main`     |
| `hotfix/`   | `main`        | `main`     |

If the repository has no `develop` branch (`git ls-remote --heads origin develop` returns nothing), use the default branch (`gh repo view --json defaultBranchRef -q .defaultBranchRef.name`) as the base for every type and tell the user you did so.

### Branch name

Format: `<type>/<short-kebab-description>`, optionally with an issue number: `<type>/<issue>-<short-kebab-description>`.

- `type` is one of `feature`, `bugfix`, `release`, `hotfix`.
- Description: lowercase, words joined by hyphens, 2–5 words, no special characters other than `-`.
- Release and hotfix branches use a version: `release/1.4.0`, `hotfix/1.4.1`.

Examples: `feature/42-add-login-form`, `bugfix/fix-null-total`, `release/2.0.0`, `hotfix/2.0.1`.

### Rules

- If the current branch is `main`, `master` or `develop`, **create a new branch**. Never commit directly to them.
- If the current branch already follows the Gitflow format, reuse it.
- If the current branch does not follow the format, ask the user whether to rename it or create a new one.
- Create the branch from the current working tree so uncommitted changes come with it:

```bash
git fetch origin
git switch -c <type>/<description>
```

## 3. Commit with Conventional Commits

Format:

```
<type>(<optional scope>): <description>

<optional body>

<optional footer(s)>
```

Allowed types:

| Type       | Use for                                                |
| ---------- | ------------------------------------------------------ |
| `feat`     | A new feature                                          |
| `fix`      | A bug fix                                              |
| `docs`     | Documentation only                                     |
| `style`    | Formatting, whitespace; no behaviour change            |
| `refactor` | Code change that neither fixes a bug nor adds a feature |
| `perf`     | Performance improvement                                |
| `test`     | Adding or correcting tests                             |
| `build`    | Build system or dependencies                           |
| `ci`       | CI configuration                                       |
| `chore`    | Other changes that don't touch source or tests         |
| `revert`   | Reverts a previous commit                              |

Rules:

- Description is imperative, lowercase, no trailing full stop; keep the whole header ≤ 72 characters (e.g. `feat(cart): add discount code field`).
- Scope is optional; use the affected area of the code in lowercase.
- Breaking changes: add `!` after the type/scope (`feat(api)!: drop v1 endpoints`) **and** a `BREAKING CHANGE: <explanation>` footer.
- Reference issues in the footer: `Closes #42` / `Refs #42`.
- Use the body to explain _what_ and _why_, wrapped at 72 characters.
- Split unrelated changes into separate commits, each with its own Conventional Commit message. Stage files explicitly (`git add <paths>`) rather than `git add -A`.
- Append the trailer `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` unless the user asks you not to.

Map branch type to the usual commit type: `feature/` → `feat`, `bugfix/` and `hotfix/` → `fix`, `release/` → `chore` (e.g. `chore(release): 1.4.0`).

Commit using a heredoc so multi-line messages are preserved:

```bash
git add <paths>
git commit -F - <<'EOF'
feat(cart): add discount code field

Allow shoppers to apply a single discount code at checkout.

Closes #42

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>
EOF
```

## 4. Push

```bash
git push -u origin <branch>
```

If the push is rejected, report the error to the user. Never force-push unless the user explicitly asks.

## 5. Open the Pull Request

- **Title**: a Conventional Commit header summarising the whole PR (for a single-commit PR, reuse the commit header).
- **Base**: from the table in step 2.
- **Body** — use this template:

```markdown
## Summary

<1–3 sentences on what this PR does and why>

## Changes

- <bullet per notable change>

## How to test

1. <step>

## Related issues

Closes #<n>
```

Omit **Related issues** if there are none. Create the PR with:

```bash
gh pr create --base <base> --head <branch> --title "<title>" --body-file - <<'EOF'
<body>
EOF
```

Add `--draft` if the user says the work is not finished.

## 6. Report back

Tell the user:

- the branch name and base branch,
- the commit header(s),
- the PR URL returned by `gh pr create`.

## Ask, don't guess

Ask the user (all questions in one go) only when:

- the branch type is unclear (e.g. it could be a feature or a bugfix),
- the changes include files that look unintended or sensitive,
- a PR already exists for the branch (`gh pr view` succeeds) — ask whether to update it instead,
- the current branch doesn't follow Gitflow naming.

Otherwise, choose sensible values from the diff and proceed.
