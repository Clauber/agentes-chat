# 0351. Where an agent may send a file

- Status: Accepted
- Date: 2026-12-29
- Extends [0015](0015-tool-gateway-and-approvals.md) (approvals), [0100](0100-voice-messages.md) (a clip's id as a file) and
  [0173](0173-approvals-level-per-agent.md) (the three levels).
- Code: `packages/engine/src/send-file-tools.ts`, `packages/engine/src/upload-address.ts`, `handsOutUploadAddress` in
  `packages/engine/src/connectors/classify.ts`

## Context

`send_file_to_url` sends a Drive file to an https address, for apps that take files at an address they hand out. It
asks nobody at the levels "Only what's risky" and "Never", so the address itself has to be one a file may go to. What a
connected app answers isn't enough for that: most answers hold what people outside the workspace wrote.

## Decision

1. **Three addresses need no question.** One a person wrote in this conversation (in the last 7 days); one that a
   connected app's tool whose job is to hand out an upload address answered with in this run; and one that Composio's
   own workbench printed in this run (5).
2. **Wrote means their own words** (`wordsOf`, [0250](0250-whose-words-a-message-carries.md)): not a line they quoted, a
   message they passed on, one relayed by a connection that only sends tasks, or words a button wrote. On a choice card,
   what they wrote instead of picking counts; an option they picked doesn't, since the agent wrote it, maybe from what
   it read. The address is compared as a browser reads it, so bold, capitals in the host or a missing last `/` change
   nothing.
3. **A tool for uploads says so of itself**: its name, its description or the names of its answer's fields speak of an
   address to upload to, or its name makes an upload (`create_media_upload`). One whose name reads, searches, follows,
   changes, confirms or runs something is none, whatever else it says, and so is one whose description opens with such a
   word or whose name is a list of `uploads`, unless the name makes an upload or gets its address; "get" is fine when
   the address itself is what it gets. Another tool's name in its description doesn't count. Of a tool of many actions,
   the action the call asks for is read the same way; it stands for the tool's name only where the tool's own `action`
   argument names it, since a server ignores an argument it doesn't have.
4. **Of its answer, only a field for an upload counts**: its whole value, by the field's own name (`upload_url`) or as
   the plain address right under one (`uploads[].url`), the ones nearest the top. Not the page where a person uploads,
   nor a field whose name is a label somebody typed. Where the nearest are on two hosts, none does. A tool named for the
   address (`get_upload_url`) may give it plainly: in a `url` at the top of the answer, or as the whole answer. An
   address in words never counts, since the words may quote a stranger's title. None counts on a host, or a site, that
   the call itself named, since the answer may only repeat it. The connector keeps a fingerprint of each on its answer's
   step (`uploadTo`), never the address, which carries its signature.
5. **Composio's workbench** runs the agent's code, so what it prints may be anyone's words. One thing counts: an address
   alone on its line, on the exact host of Composio's file store and among a session's files, printed by a server at
   Composio's own address, when the call didn't name that host. A tool that runs any action by its path keeps asking.
6. **Any other address is a person's decision.** The card says the file's name and the whole host, as the server reads
   it, never the rest of the address or the form's values (`shownInput`), and a yes is for that version of the file and
   that address. No "Always approve" covers such an address. In a routine or a run nobody is behind, the card goes where
   that run's other cards go. An address in a routine's instructions is one of these: whoever may edit the routine, an
   agent included, wrote them, and no person wrote it in the room the routine works in. So such a routine asks on each
   run, unless the app's own tool gives it the address.
7. **"Never" stays absolute**: nothing is asked, so such an address is refused, and the answer says what to do: give the
   file to the app through its own tool, or have a person write the address or let this agent ask. Where no person
   writes (a routine's room, an email thread's, a conversation between agents), it leaves out having one write the
   address there. A request that was already waiting when its agent was set to "Never" stays, since a person's yes on it
   is the only way it goes; one whose address needs no question is released, as any other. "Always" asks for every
   address.

## What is trusted

The description of a connected app's tool. For a server connected by address its owner writes it, and could describe a
tool falsely, but whoever connected that server already chose to send it the workspace's data. Our own catalog's servers
are their vendors'. A tool we don't recognise as one for uploads costs a card, or a refusal at "Never", and no more.

A field of the app's answer that is named for an upload. A tool for uploads that also answers with what strangers named
(a custom field, a form's answer called `upload_link`) could pass theirs, where the app's own address is missing or lies
deeper: by its shape one can't be told from the other. So could an address that one call stored and an upload tool gives
back for its id alone, since only that tool's own call is compared.

Composio's file store is shared by all who use Composio: an address of someone else's session there, good for an hour,
counts when the agent's own code prints it alone on a line. An agent that runs code there can already send what it holds
from there.

A person's own message is trusted whole: a stranger's text they paste without quoting it reads as theirs.
