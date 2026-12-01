## Architecture

- Build the entire application as a single HTML file containing all HTML, CSS, and JavaScript.
- Do not use frameworks (such as React), build systems, bundlers, or preprocessors — use plain HTML, CSS, and vanilla JavaScript only.

## Git Workflow

- Never develop or commit directly on `main`. Before making any changes, create a branch following the Gitflow conventions in the `create-pr` skill (e.g. `feature/<description>`, `bugfix/<description>`).
- Always use the `create-pr` skill (`.agents/skills/create-pr/SKILL.md`) when finalising a task, to commit with Conventional Commit messages, push the branch and open a Pull Request.
