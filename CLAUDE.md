@AGENTS.md

## Worktrees in Tam's fork

Thread worktrees live in `G:\Sorted\Code\t3code-dev-home\worktrees\t3code` and fill the disk if they're left behind.

- **A thread removes its own worktree once its work is merged,** before it hands back. Run `git worktree remove <path>` (no `--force`), then `git worktree prune`, from the main checkout `G:\Sorted\Code\t3code`. Keep the branch. If Windows refuses because the thread's own process still holds the folder, say so in the hand-back; the coordinator removes it once the thread's turn has stopped.
- **The coordinator never settles a thread whose worktree still exists,** unless the thread was told to keep it. Check `git worktree list` before settling.
- **Once a week, or as part of `/syncupstream`,** remove every worktree whose branch is merged into `treflex-main` and has no changed or untracked files. Report unmerged worktrees older than 14 days to Tam rather than deleting them.
