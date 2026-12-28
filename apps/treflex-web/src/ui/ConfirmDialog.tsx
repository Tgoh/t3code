import { Show } from "solid-js";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./AlertDialog";
import { Button, type ButtonVariant } from "./Button";

/** Asks before something happens. Render it in a `Presence`, as any dialog. */
export function ConfirmDialog(props: {
  question: string;
  consequence?: string;
  /** The confirming button's text. */
  action: string;
  /** The confirming button's look; destructive unless set. */
  variant?: ButtonVariant;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog onClose={props.onClose}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.question}</AlertDialogTitle>
          <Show when={props.consequence}>
            <AlertDialogDescription>{props.consequence}</AlertDialogDescription>
          </Show>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
          <Button
            variant={props.variant ?? "destructive"}
            onClick={() => {
              props.onConfirm();
              props.onClose();
            }}
          >
            {props.action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
