import { type ReactNode, useState } from "react";
import { useSession } from "@/auth/AuthContext";
import type { AuthUser } from "@/auth/types";
import { UserIcon } from "@/components/common/icons";
import { SettingsGroup, SettingsLoading, SettingsRow, SettingsSheet } from "./SettingsLayout";

/** The account's picture, or the user icon when there is none or it does not load. */
function Avatar({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false);
  if (url === null || failed) return <UserIcon size={16} className="shrink-0 text-muted-foreground" />;
  // The name or address beside it says whose it is.
  return <img src={url} alt="" onError={() => setFailed(true)} className="size-5 shrink-0 object-cover" />;
}

function WithAvatar({ user, children }: { user: AuthUser; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      {/* Keyed by the address, so a new picture gets a fresh try after an old one failed. */}
      <Avatar key={user.avatarUrl} url={user.avatarUrl} />
      {children}
    </span>
  );
}

/**
 * Who is signed in (ST-01, ST-02): the picture or the user icon, the name and the address. With no
 * name the address is the identity, printed once.
 */
export function AccountGroup() {
  const { user } = useSession();
  const name = user?.name?.trim() ?? "";
  return (
    <SettingsGroup id="account" title="Account">
      {user === null ? (
        <SettingsLoading label="Loading your account…" />
      ) : (
        <SettingsSheet>
          {name !== "" && (
            <SettingsRow label="Name" layout="short">
              <WithAvatar user={user}>{name}</WithAvatar>
            </SettingsRow>
          )}
          <SettingsRow label="Email" layout="short">
            {name === "" ? (
              <WithAvatar user={user}>
                <span className="font-mono text-data">{user.email}</span>
              </WithAvatar>
            ) : (
              <span className="font-mono text-data">{user.email}</span>
            )}
          </SettingsRow>
          <SettingsRow label="Sign-in">Your UW email and a 6-digit code. There is no password to change.</SettingsRow>
        </SettingsSheet>
      )}
    </SettingsGroup>
  );
}
