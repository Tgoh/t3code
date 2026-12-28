// Follows apps/web/src/components/pullRequest/pullRequestSavedViews.ts.
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { changeView, deleteView, saveView } from "./PullRequestsActions";
import PullRequestsPage, { type IPullsPatch, setPullsPreferences } from "./PullRequestsPage";
import { type ISavedViewsKind, SavedViewsMenu } from "./SavedViews";
import { pullRequestListPreferences, type PullRequestListPreferences } from "./stockFiles";

const EXAMPLE_NAME = "PRs Requesting My Review";

const KIND: ISavedViewsKind<PullRequestListPreferences> = {
  MenuLabel: "Saved pull request views",
  SaveTitle: "Save PR view",
  RenameTitle: "Rename PR view",
  Placeholder: EXAMPLE_NAME,
  suggestedName: ({ involvement }) => (involvement === "reviewing" ? EXAMPLE_NAME : ""),
  keyOf: (held) => {
    const kept = pullRequestListPreferences(held);
    return JSON.stringify({ ...kept, labels: kept.labels?.toSorted() });
  },
};

/** Clears what the view doesn't say, so that nothing of the filters before it stays. */
const patchTo = (held: PullRequestListPreferences): IPullsPatch => ({
  involvement: held.involvement,
  state: held.state,
  projectId: held.projectId ?? null,
  host: held.host ?? null,
  q: held.q ?? null,
  draft: held.draft ?? null,
  review: held.review ?? null,
  checks: held.checks ?? null,
  author: held.author ?? null,
  labels: held.labels ?? null,
  sort: held.sort ?? null,
});

export function PullRequestViewsMenu() {
  const page = useProvider(PullRequestsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  return (
    <SavedViewsMenu
      kind={KIND}
      views={pageState().Views}
      preferences={pageState().Preferences}
      onApply={(held) => void dispatch(setPullsPreferences, page, patchTo(held))}
      onSave={(name) => dispatch(saveView, page, name)}
      onRename={(id, name) => dispatch(changeView, page, id, name)}
      onUpdate={(id) => void dispatch(changeView, page, id, null)}
      onDelete={(id) => void dispatch(deleteView, page, id)}
    />
  );
}
