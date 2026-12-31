import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { SkillPage } from "@/components/skills/SkillPage";

/**
 * A skill's page: its text, who knows it, who has access and its versions. `?teach=1`, right after it is installed,
 * asks which agents know it while none does; `?change=`, from a notice or the list, opens on a change that waits;
 * `?edit=1` opens its editor.
 */
export const Route = createFileRoute("/org/$orgId/skills/$skillId")({
  validateSearch: (search: Record<string, unknown>): { teach?: 1; change?: string; edit?: 1 } => ({
    teach: search.teach === undefined ? undefined : 1,
    change: typeof search.change === "string" ? search.change : undefined,
    edit: search.edit === undefined ? undefined : 1,
  }),
  component: function SkillRoute() {
    const { skillId } = Route.useParams();
    const { teach, change, edit } = Route.useSearch();
    return (
      <Main>
        <SkillPage key={skillId} id={skillId} teach={teach !== undefined} change={change} edit={edit !== undefined} />
      </Main>
    );
  },
});
