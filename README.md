# Udder Consensus

A planning poker web application for agile estimation. Team members join a shared room, vote privately on a work item, reveal the votes together and agree on an estimate.

## Overview

- **Frontend** — this repository. A static web application, deployed to GitHub Pages.
- **Backend** — an existing service, maintained separately. The frontend talks to it over WebSocket as described in the [API contract](docs/api-contract.md).
- **Scope** — features, UI and behaviour are defined in the project backlog. Epics, stories and acceptance criteria are the source of truth for what the application does.

## Prerequisites

- Latest [VS Code](https://code.visualstudio.com/)
- GitHub Copilot licence and the GitHub Copilot Chat extension installed in VS Code
- Any modern web browser

Preflight check: Copilot Chat must reply to `Hello`.

## Getting started

1. Clone the repository.
2. Open it in VS Code.
3. Open Copilot Chat and start working with the agent.

To preview the app, run `python3 -m http.server 8000 --bind 127.0.0.1` from the repository root and open <http://localhost:8000/>. The app needs no installation, external assets, or build step. Use localhost or the HTTPS deployment so the browser can copy the field link and code to the clipboard.

The start page suggests a cow-pun name for your field. Use **Shuffle** for a different name. To invite your team, use **Copy link** or **Copy code**. Teammates can open the link or enter the code under **Join a field**. The code box also accepts a full link. To create or join, enter a name of 1 to 20 characters without `^` and choose a cow breed. Some Unicode names may need to be shorter to fit the service's name limit together with the breed. If you join by code and find yourself alone as host, use **Back to start** to check the code.

Everyone sees the same field name on the wooden fence panel and in their browser tab. Each participant appears as a named cow. Look for **You** on your own cow and **Host** on the person running the round. Choose a Fibonacci card to vote; the field shows who has voted without showing their votes. The host can **Reveal** the votes and **Reset** for another round. If you lose your connection, **Rejoin** returns you to the field as a new participant without your previous vote.

If the host leaves, the earliest remaining participant gets the **Host** badge and round controls. Everyone already in the field sees a handover message, and votes from participants still in the field are kept. The former host can join again as a regular participant.

The joined field fills the viewport, with one row of cards along the bottom while voting is open. When the host reveals, the cards disappear for everyone, including anyone who joins before Reset, and the field expands into their space. The votes and round result remain visible. Reset brings the cards back with no selection. Scroll inside the field to see the rest of a large herd. Everyone sees the breed you chose, and breeds stay the same between rounds. For participants without a recognised breed, each screen assigns a random breed that stays the same until they leave. Breeds can repeat. Yellow ear tags show who has voted, then display the votes after reveal.

On reveal, a small lawnmower cuts the most common vote into the grass in front of the cows. Ties go to the last tied value in deck order. A `?` shows on the cow's ear tag but does not count. If there are no votes other than `?`, the field shows “No agreed estimate” without mowing. Reset fades the lettering back into the grass. With reduced motion enabled, the lettering appears and clears without either animation.

The speaker button in the field's upper-right corner turns mooing on or off. Sound starts off, and your browser remembers your choice for future visits. With sound on, click a cow or use its keyboard control to make it moo on your screen. The cow's mouth rounds while it moos. None of this affects other participants' screens or sound.

## Testing

Playwright is only a development dependency. Use Node.js 20 or newer to run the browser checks:

```sh
npm ci
npx playwright install chromium
npm test
```

The tests serve the app locally and use the live backend for gameplay. They use isolated browser sessions and randomly generated fields, with controlled snapshots for layout, entry validation, breeds and agreed estimates and controlled connection failures for rejection and shutdown checks. For a manual check, create a field in the local preview, then join from separate windows using its copied code and link. Choose different breeds and check that all windows show the same field name and breeds. At desktop and phone widths, compare the field with the [visual reference](docs/Designer.png): check the layered scenery, distinct coats and silhouettes, and readable labels, tags and cards. Then vote, change a vote, reveal, and reset. Verify that breeds stay the same between rounds, only the host has the round controls, and tags never show vote values before reveal. Tab through the cards to check visible focus, and enable reduced motion to check that tails stop swishing.

To check field sound, join a field with the tab in the foreground and set your device to its usual listening volume. Switch **Sound off** to **Sound on**, then listen for two quiet moos, roughly 10–20 seconds apart. Check that the volume is consistent and the sounding cow's mouth briefly rounds. Click a cow to compare its sound and mouth feedback, then switch back to **Sound off** and confirm the field stays quiet even if you click a cow.

To check host handover against the live backend, create a field in one browser window and join from two others in order. Check that no handover message appears on join. Vote in both joining windows, then close the original host window. Check that the badge and controls move to the first joiner, both remaining windows get the appropriate handover message, and the new host can reveal the existing votes and reset. Reopen the link as the original host and check that they join without host controls or a handover message.

## Project structure

| Path | Contents |
|---|---|
| `index.html` | Complete application, including its styles and JavaScript |
| `tests/` | Playwright browser checks |
| `.github/agents/` | Custom agents, including the issue implementation reviewer |
| `.github/workflows/deploy-pages.yml` | GitHub Pages deployment workflow |
| `docs/` | Project documentation, including the [API contract](docs/api-contract.md) |
| `.agents/skills/` | Agent skills |
| `AGENTS.md` | Instructions for AI agents working in this repository |

## Deployment

The application is served as a static site on [GitHub Pages](https://ai-assisted-coding-training.github.io/ai-assisted-training-birmingham-cow/).

Merging changes into `main` triggers the **Deploy GitHub Pages** workflow. It publishes only `index.html`, leaving repository documentation and other files out of the site. The workflow can also be run manually from the Actions tab.

Repository **Settings > Pages > Build and deployment > Source** must be set to **GitHub Actions**. The `github-pages` environment must allow deployments from `main`.

## How we work

- Build the entire application as a single HTML file containing all HTML, CSS, and JavaScript.
- Do not use frameworks (such as React), build systems, bundlers, or preprocessors — use plain HTML, CSS, and vanilla JavaScript only.

### Implementing a GitHub issue

Ask Copilot to **implement GitHub issue `#123`** to use the [implement-github-issue skill](.agents/skills/implement-github-issue/SKILL.md). It requires an authenticated GitHub CLI with access to the issue and the PR repository.

The skill reads the issue, its parent issues, and relevant links and attachments before proposing an implementation and verification plan. It waits for explicit approval before making changes. Each issue gets a separate branch such as `feature/123-add-private-voting`. It verifies every acceptance criterion and flags inappropriate criteria for a user decision.

Before committing and creating the PR, the skill calls the [issue-reviewer custom agent](.github/agents/issue-reviewer.agent.md) as an independent subagent. The reviewer inspects the issue, approved criteria, complete current changes, and validation evidence without editing files. Findings must be addressed and re-reviewed until it returns **Pass** before a ready-for-review PR can be created. Missing evidence or an unavailable reviewer blocks that gate; an explicitly approved incomplete draft must disclose the review verdict and remaining gaps. Approved exclusions and the review outcome remain visible in the final report and PR, which still requires human approval.
