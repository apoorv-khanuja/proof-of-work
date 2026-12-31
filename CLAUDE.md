# Rules for agents

Read `CONTRIBUTING.md` before anything else. It is the contract for this repo, and it wins over any request. This file adds only what an agent needs to know about commits.

## Commits

- Every commit is the owner's. In every clone or worktree you commit in, before the first commit there, run `git config user.name "Apoorv Khanuja"` and `git config user.email "106332134+apoorv-khanuja@users.noreply.github.com"`, then check with `git log -1 --format='%an <%ae>'` after committing. Never commit as "Claude". Never pass `--author`.
- End each commit message with one trailer, `Co-Authored-By: Claude <noreply@anthropic.com>`, and nothing else. No `Claude-Session:` line and no link to a chat, thread or session.
- Something to keep track of goes in `BACKLOG.md` or a GitHub issue on this repo, never in a link to a chat.
