import { useSignOut } from "@/auth/useSignOut";
import { SignoutIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { SettingsGroup, SettingsRow, SettingsSheet } from "./SettingsLayout";

/**
 * Sign out (ST-16, ST-17): the shell's own sign-out. While it runs the button says so and cannot be
 * pressed again; if it fails, the hook says so in a toast and the student stays signed in, here.
 */
export function SessionGroup() {
  const { signOut, isPending } = useSignOut();
  return (
    <SettingsGroup id="session" title="Session">
      <SettingsSheet>
        <SettingsRow
          label="Sign out"
          action={
            <Button variant="secondary" size="sm" pending={isPending} onClick={signOut}>
              {isPending ? (
                "Signing out…"
              ) : (
                <>
                  <SignoutIcon />
                  Sign out
                </>
              )}
            </Button>
          }
        >
          Ends your session on this browser. Your schedules and watchlist stay with your account.
        </SettingsRow>
      </SettingsSheet>
    </SettingsGroup>
  );
}
