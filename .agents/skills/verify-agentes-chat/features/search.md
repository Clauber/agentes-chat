# Workspace search and quick navigation

## Setup

Record the full Git head, browser, dimensions and test results. Use a new local database and two synthetic accounts at example.com. The second account must be an ordinary member. Never use a shared workspace. Start the browser recording signed out at the base URL. Follow the real sign-in and navigation flow at desktop width and at 390 px. Check 320 px for overflow.

Post two distinct messages sharing a word in a channel both members can read. Add a thread reply. As the first account, put the same word and unique markers in a private channel and a DM that exclude the second account. Confirm that the sender can find each marker before testing the reader. Wait for indexing. Record which channels and messages the sender can see. Do not record passwords, invitations, tokens or real data.

## Journeys

Save flat evidence outside Git. Prefix each filename with the matching AC number. Record the expected and actual result for every check, including failures. Use the real UI and full search response. A fixture, a prototype or an empty index cannot prove isolation.

1. **AC1, launcher.** Visit home, a channel, a DM and search results. Check that the top bar has one labeled workspace launcher. Check the collapsed sidebar and the narrow drawer for a competing input.
2. **AC2, suggestions.** Submit a query and reopen the field. Check recent searches. Search by known names for people, agents, channels and pages. Check message suggestions against the posted text. Change the query quickly and check for stale hits.
3. **AC3, results.** Press Enter with words, with a filter and with filters alone. Add and remove chips. Exercise type tabs and sort order. Select a message and a reply. Match the destination and highlight to their original IDs. Repeat with a DM and a message outside the latest viewport.
4. **AC4, shortcuts.** Use Cmd or Ctrl with K and the search menu action. Confirm the same field receives focus. Use Cmd or Ctrl with F in a channel and a DM. Verify scope and verify native Find remains available outside chat.
5. **AC5, commands.** Open command mode without a shortcut. Check the existing role-appropriate destinations, creation and invitation actions, settings, themes, help, apps and agent options. Open a draft and verify it stays unsent. Compare the ordinary member with the owner.
6. **AC6, local filters.** Check Tasks and Drive. Each filter names its view and narrows only that list. Verify local shortcuts and the workspace query remain independent.
7. **AC7, navigation.** Use Tab, arrows, Enter, Escape and Backspace. Inspect accessible names, active option and focus return. Follow a scoped search URL and a message link. Check Back, Forward and reload. Confirm the selected hit, query, filters and scroll position survive the return.
8. **AC8, visibility.** Sign out and sign in as the second account. Check recents, suggestions, counts, snippets and full results for each marker. Search the shared word and require a positive public match. Inspect the response for hidden IDs and text. Test a private scope link. It must neither disclose private data nor fall back to unscoped results.
9. **AC9, responsiveness.** Repeat the main flow with touch-sized widths, light and dark themes and reduced motion. Check overflow, focus and scroll after dismissal. Type and submit during opening. Confirm immediate keyboard input, no page fade and no animation under reduced motion. Record any untested native platform separately.

Run the touched behavior tests one file at a time, lint, typecheck and boundaries. Run the fork and local merge checks in SKILL.md on the same SHA. Never claim a green run for a different head.
