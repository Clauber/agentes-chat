# 0319. Synchronize wiki pages with a Git repository

- Status: Accepted
- Date: 2026-12-18
- Amends: ADR 0023 (wiki pages and versions), ADR 0227 (Git hosts)

## Context

Teams want to edit Markdown both in the wiki and with Git tools. An import is a one-time copy. Repeating an import
cannot distinguish a local edit from a remote edit, preserve their common base or safely handle a missing file.

## Decision

### Connecting an existing wiki

Migration 0476 adds two empty tables. It neither updates wiki pages nor sets up a connection. Existing imports,
links, versions, audiences and trash continue to work independently. There is no Git activity for an unconnected wiki.

A workspace member with both `edit_wiki` and `manage_connectors` opens **Wiki → More → Git sync**. They choose
a team account, repository, branch, folder and interval, then select **Connect and sync**. Repository discovery
uses the connected host when it supports listing. The path can also be entered by hand. Each wiki folder can have a
destination of its own (the last addendum of 2026-12-28). The branch and the folder are picked from what the repository has (see the addendum of 2026-12-28): the
default branch and `wiki/` come chosen, and `.` is the repository root. An empty repository can start on the selected
branch. Branch, folder and interval work as they come, so both apps keep them folded under **Advanced settings**, while
connecting and on the sync's own page: the form asks for the wiki's folder and the repository.

The selected folder is on the Git side. The first sync can publish **all eligible pages in the wiki** and import
all eligible Markdown files in that folder. Review who can read the repository before connecting. Changes to
repository access are managed on the Git host. Disconnect before choosing another repository, to avoid carrying common
versions to an unrelated one. Its branch and folder change in place (the addendum of 2026-12-28 on planning).

Because the repository can have a different audience, a manager controls publication in the app. Connecting,
changing the schedule, disconnecting, running a manual sync and resolving conflicts stay out of MCP and Lodi's
tools. Scheduled runs use the permissions of the member who configured sync.

### What travels

- Only live, unlocked pages with no reader, agent or editor restrictions are eligible. Recheck eligibility when
  applying edits, returning conflicts and before publishing. Skip imports into folders that would restrict the new
  page. Restricting an already published page stops future updates. Its earlier Git history remains on the host.
- Only regular UTF-8 `.md` and `.markdown` files travel. Hidden paths, symbolic links, submodules and other files
  stay out. It does not copy attachments or permissions. What a file's header carries is in the addendum of
  2026-12-28 on the files.
- A file's initial path supplies its folder and title. A new wiki page gets a path from its folder and title.
  Store that path against the page ID, so a later title change keeps the file stable. A Git rename appears as a
  new file and a missing old path. The old page needs review.
- Limit each side to 2,000 notes, 200,000 bytes per note and 20,000,000 bytes of Markdown in total. Reject invalid
  content or an oversized sync. A partial tree must never count as a set of remote deletions.

### Reconciling changes

Each run fetches the branch and compares Git and wiki text with their last common version. Equal text on first
contact links the two histories. Different text at a matching path requires review, including an empty version.
After that, one-sided edits propagate. Independent changes can merge by line. Overlapping changes wait for review
while other files keep moving.

A reviewer can compare both full versions and the common base, keep either version, or edit a combined copy.
A revision check rejects a decision based on a stale page or a more recent conflict observed by sync. A missing
file in Git needs an explicit choice to restore it or move the page to the wiki trash. Trashing a page in the
wiki leaves its Git file in place. The normal trash purge clears the stored Markdown and conflict copies. The
path stays reserved until disconnect so the next run cannot silently recreate a permanently deleted page.

Write imported edits through the normal wiki version, link and audit paths. Record the observed Git base in the
same transaction as incoming changes. After a successful push record the published bases. A failed push leaves
local edits pending for a fresh comparison on retry. Multiple changed pages share one ordinary fast-forward
commit by `agentes.chat Wiki`. A concurrent push can reject it. Never force-push or create empty commits.

### Scheduling, storage and deployment

- The worker checks every minute. An automatic interval is 1, 5, 15, 30 or 60 minutes. A pause or manual-only
  setup still permits **Sync now**. A database lease prevents concurrent runs from advancing the same base.
  Scheduled runs recheck the configuring member's permissions and the team connection.
- PostgreSQL stores the destination, schedule, run state, path mappings, common Markdown bodies and any
  outstanding conflict texts. Only an authorized request for an individual conflict returns those texts.
  Disconnect deletes the configuration and mappings, including unresolved comparisons. Both histories remain.
- A [workspace reset](0201-resetting-a-workspace.md) stops new runs. Active workers check for a reset before
  importing pages and before pushing. Reset erases the schedule, file mappings and conflict texts. The team
  account and Git history remain. A manager must reconnect the wiki before sync can resume.
- The server uses the existing team credentials for GitHub, GitLab, Bitbucket or a connected HTTPS Git host.
  They stay out of the wiki tables, command arguments, responses and logs. Refreshing a team credential on the
  same server preserves mappings. A server change cannot redirect an existing sync.
- The container includes Git. Other installations need Git with `http.curloptResolve` and a writable temporary
  directory. The server checks for this option before network access, pins the validated public address and
  disables redirects. Each operation uses a temporary bare repository and index, with no filesystem checkout.
  The server requests a shallow, filtered fetch. Hosts that ignore filters may transfer other blobs as well.

## Consequences

Users get a manual run, a last successful sync and commit, a count and sample of pending pages, and a list of
conflicts. Sync is periodic, so remote changes become visible after a run. A repository with a protected branch
requires a writable branch or a change to its Git host permissions. Disconnecting and reconnecting starts a new
comparison without the previous common bases.

## Addendum of 2026-12-28: the branch and the folder come from the repository

Both were text fields. A name typed wrong was saved, and the mistake showed only as a failed run minutes later.

- Once an account and a repository are chosen, the server asks the repository itself, on every host, over the same
  pinned address and credential as a sync: `git ls-remote` for its branches and the default one, then a shallow fetch
  without file contents for the folders of the chosen branch and how many Markdown files each holds. Two reads,
  `GET …/wiki/git-sync/branches` and `…/folders`, ask for the same two permissions as connecting. Nothing is stored.
- A folder over the limit of 2,000 notes is listed with its count and can't be picked. A folder that doesn't exist can
  be named, and appears with the first sync, since Git keeps no empty folder.
- The branch is checked before the settings are saved. One that isn't in the repository is refused with
  `wiki.git_branch_missing` unless the request says `createBranch`, which the apps send only when the person chose to
  create that name. A misspelled branch is never created by itself.
- A new branch starts from the default branch's last commit, so its folders are the ones listed. The push asks the host
  to refuse if the name has appeared meanwhile (`--force-with-lease` with an empty expected value), so it never moves a
  branch someone else made.
- A repository the account can't open answers `wiki.git_repository_unavailable`, beside the field that names it.

## Addendum of 2026-12-28: what a page's file looks like

A page came out as its text alone. Its tags stayed behind, a title changed in the wiki never reached the file, a file's
own header showed as text at the top of its page, and `[[links]]` opened nothing on the Git host.

- **The header carries the title and the tags.** `title`, `tags` and `aliases` are read from a file's YAML header and
  written there, and the header stays off the page's text. Every other key, the order of the lines and how they end are
  kept as written. A file with no header stays without one while its name says the title and the page has no tags.
- **A file with no title goes by its first heading** when that is its name written out: `plantao.md` that opens with
  "# Plantão" is the page Plantão. Any other heading is only text, and the name is the title.
- **Links read on both sides.** `[[Page]]` becomes `[[wiki/Folder/page|Page]]` in the file and comes back as `[[Page]]`,
  labels and sections included. The path starts at the repository's root, not at the folder that syncs: Obsidian and
  GBrain open the whole repository, and GBrain joins two pages only by the full path. A link the file already had stays
  as it was written, the way GitHub shows (`[Page](../Folder/page.md)`) included, a name in `[[ ]]` finds its file as
  Obsidian finds it, and links in code are only text. What isn't known to be a page or a file is left alone.
- **The two forms are one text.** Pages and files are compared and merged in a form in between, so a header or a link
  written the other way is never a difference to review.

## Addendum of 2026-12-28: a run is a plan, then its writing

- **Plan, then apply.** A run compares both sides into a plan (what comes in, what goes out, what merges, what waits for
  a choice, what leaves) and then applies it. `POST …/wiki/git-sync/preview` answers that same plan and writes nothing,
  so the numbers shown before connecting are the ones the first run has.
- **The branch and the folder change in place.** The pages keep their files' paths, and the first run there meets each
  one again with no common base: equal texts join, different ones wait for a choice. What was in the old place stays.
- **What it did is kept.** `wiki_git_runs` holds a line for each run that changed something or failed: its counts, its
  files (100 at most), the commit and who changed each file, from the last 50 commits, joined to the member with that
  email. The same failure over and over is one line that says since when. 200 lines a connection, deleted with it.
- **Choosing.** A conflict says who changed each side and when, and both versions come as the wiki writes them. The
  person joins them part by part, and may still write the text.

## Addendum of 2026-12-28: each folder its own repository

One destination for a whole wiki put marketing's pages in the engineers' repository, or kept the wiki out of Git.

- **A connection carries one folder and everything under it, or the whole wiki** (`wiki_git_syncs.folder`, "" for all of
  it, one per folder). The closest connected folder over a page takes it, so a page goes to one repository and no
  other. Files are named from that folder down, so a folder's name isn't repeated in its repository.
- **A folder both sides have is one.** `atas` in the repository and `Atas` in the wiki are the same folder, whatever
  their capitals and accents: each side keeps the name it has, and neither gets a second one.
- **A page that changes hands goes on both ends.** Once the new repository has it, its file leaves the old one, in a
  commit there. Until then it stays, so a page is never in neither. The old one runs as soon as the page arrives, not at
  its own next hour: whoever reads it may have no business with the page any more. A paused one waits to run again.
- **A page moved to where nobody sends it leaves too.** Moved to a folder with no repository, open or limited, or to a
  limited one whose repository nobody agreed to send it to, its file leaves the old repository with that one's next
  run, and the page is in the wiki alone (`wiki_git_sync_files.moved_at`, set by the move of a page or of a folder into
  another, cleared once the sync carries the page again). A file changed in Git since the last run stays: it is
  nobody's to delete. The history of the repository keeps every version, as Git does.
- **Only a move does that.** A page limited where it is stops being sent and one deleted is gone from the wiki, and the
  file each had stays in Git as it was. A folder with a new name in the same place is no move.
- **Two folders never share a place.** The same branch of the same repository with one folder inside the other is
  refused with `wiki.git_directory_taken`, since each would bring the other's files in as its own.
- **A limited folder goes only when someone agrees.** The pages of a folder only part of the workspace sees stay in the
  wiki until the request says `shareLimited`, which the apps send after saying that whoever reads the repository reads
  these pages. The folder's own access is all that was agreed to: a page narrower than its folder stays in the wiki, and
  so do the pages of a folder limited later. A file that comes in takes the folder's access.
- **Who doesn't see a folder learns nothing of it.** Its connection, conflicts and activity are left out of every answer
  to them, and a request for one by its id answers as if it weren't there. Managing one takes seeing the folder besides
  `edit_wiki` and `manage_connectors`.
- **Apps from before.** Every route without an id means the whole wiki's connection, the only one they know.
- A folder renamed or moved keeps its connection, and one deleted takes it along. The repository keeps what it has.

## References

- [Git fetch](https://git-scm.com/docs/git-fetch)
- [Git push](https://git-scm.com/docs/git-push)
