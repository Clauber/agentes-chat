import { expect, test } from "bun:test";
import { claudeCodeSentence } from "../src/sandbox-tools";

test("a computer someone connected keeps running Claude Code from the shell, taking the session id from the turn", () => {
  const text = claudeCodeSentence(true);
  expect(text).toContain('claude -p --session-id <id> "<task>"');
  expect(text).toContain('claude -p --resume <id> "<follow-up>"');
  expect(text).toContain('"# This turn"');
  expect(text).toContain('executor "claude"');
});

test("the workspace's own computer never sends an agent to a shell with no sign-in", () => {
  const text = claudeCodeSentence(true, true);
  expect(text).not.toContain("claude -p");
  expect(text).toContain('start_task with executor "claude"');
  expect(text).toContain("never ask anyone to sign in");
});

test("without background tasks it offers nothing it can't do", () => {
  expect(claudeCodeSentence(false, true)).not.toContain("start_task");
});
