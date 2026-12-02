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

To preview the Highland cow-themed coming-soon page locally, open `index.html` in a browser. Its illustration, favicon, and styles are all inline; no installation, external assets, or build step is needed.

## Project structure

| Path | Contents |
|---|---|
| `index.html` | Complete coming-soon page, including its styles |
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

### Implementing a Jira ticket

Ask Copilot to **implement Jira ticket `PROJ-123`** to use the [implement-jira-ticket skill](.agents/skills/implement-jira-ticket/SKILL.md). It requires authorised Jira read access through TWG or an available Jira tool, plus GitHub CLI authentication to publish the PR.

The skill reads the ticket and proposes an implementation and verification plan, then waits for explicit approval before making changes. Each ticket gets a separate branch such as `feature/PROJ-123-add-private-voting`. It verifies every acceptance criterion, flags inappropriate criteria for a user decision, and creates a PR for human approval once verification is complete. Exclusions require explicit approval and remain visible in the final report and PR; the skill does not merge the PR or update Jira automatically.
