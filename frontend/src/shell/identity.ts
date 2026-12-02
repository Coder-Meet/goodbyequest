import type { AuthUser } from "@/auth/types";

/**
 * How the shell names the account (SH-09): its address, as the design's user block prints it
 * (DESIGN-SPEC e), since the address is what tells two UW accounts apart. Clerk can leave the
 * address empty; then the name, and a plain label when there is neither.
 */
export function accountLabelOf(user: AuthUser): string {
  return user.email.trim() || user.name?.trim() || "Your account";
}
