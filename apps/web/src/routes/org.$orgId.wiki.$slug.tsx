import { createFileRoute } from "@tanstack/react-router";

/**
 * One wiki page (`processos/onboarding`, the folder kept in the slug), drawn by the wiki's own route: the list beside
 * it stays as it was, its folders open and its place kept, from one page to the next.
 */
export const Route = createFileRoute("/org/$orgId/wiki/$slug")({ component: () => null });
