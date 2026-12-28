import { Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import {
  acceptLinkQuestion,
  dropLinkQuestion,
  type ILinkQuestion,
  startLinkWithoutProject,
} from "./linkedPrompt";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";

function questionCopy(question: ILinkQuestion): {
  Title: string;
  Description: string;
  Accept: string;
} {
  switch (question.Kind) {
    case "clone":
      return {
        Title: `You don't have ${question.Repository}`,
        Description: "Clone it to work on it here, or start without a project.",
        Accept: `Clone ${question.Repository}`,
      };
    case "checkout":
      return {
        Title: `Check out ${question.Name}?`,
        Description:
          "This puts the pull request's code in a new worktree and runs your project's setup script on it.",
        Accept: "Check out",
      };
    case "replace":
      return {
        Title: "Linked prompt ready",
        Description: "This thread already has a draft. Replace it with the linked prompt?",
        Accept: "Replace draft",
      };
  }
}

/** What an opened prompt link asks before it goes on. */
export function LinkedPromptDialog() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const close = () => void dispatch(dropLinkQuestion, environment);
  return (
    <Presence when={environmentState().Local.LinkQuestion}>
      {(question) => {
        const copy = () => questionCopy(question());
        const problem = () => {
          const held = question();
          return held.Kind === "clone" ? held.Problem : null;
        };
        return (
          <AlertDialog onClose={close}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>{copy().Title}</AlertDialogTitle>
                <AlertDialogDescription>{copy().Description}</AlertDialogDescription>
                <Show when={problem()}>
                  {(message) => (
                    <p role="alert" class="text-sm wrap-anywhere text-destructive">
                      Clone failed: {message()}
                    </p>
                  )}
                </Show>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Show when={question().Kind === "clone"}>
                  <Button
                    variant="outline"
                    onClick={() => void dispatch(startLinkWithoutProject, environment)}
                  >
                    Use without project
                  </Button>
                </Show>
                <Button onClick={() => void dispatch(acceptLinkQuestion, environment)}>
                  {copy().Accept}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        );
      }}
    </Presence>
  );
}
