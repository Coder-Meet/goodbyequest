import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { reloadPage } from "./reloadPage";
import { useSessionExpiredPrompt } from "./useSessionExpiredPrompt";

/**
 * "Your session expired." (G-09; DESIGN-SPEC f, States, `states-expired`). Mount it once inside the
 * app shell. It cannot be dismissed: every request would fail until the student signs in again. The
 * way out is the home page, or a reload when signing out failed.
 */
export function SessionExpiredDialog() {
  const { open, signInAgain, isPending, signOutFailed } = useSessionExpiredPrompt();
  return (
    <AlertDialog open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Your session expired.</AlertDialogTitle>
          <AlertDialogDescription>
            Sign in again to keep going. You’ll come back to this page.
            {signOutFailed && " If that keeps failing, reload the page."}
          </AlertDialogDescription>
          <p className="text-small text-muted-foreground">This happens after a long time away. Nothing in your schedules was lost.</p>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="link" asChild>
            <Link to={routes.landing()}>Back to home</Link>
          </Button>
          {signOutFailed && (
            <Button variant="secondary" onClick={reloadPage}>
              Reload page
            </Button>
          )}
          <Button onClick={signInAgain} disabled={isPending}>
            Sign in again
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
