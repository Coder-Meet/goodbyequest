import { Link } from "react-router-dom";
import { WAY_IN_LABEL } from "../content";
import { useWayIn } from "../useWayIn";

/**
 * "Sign in" for a visitor, "Go to app" once signed in (LA-01). While the session loads it holds the
 * same space empty, so nothing flashes from one to the other (LA-02).
 */
export function WayInLink({ className }: { className?: string }) {
  const wayIn = useWayIn();
  if (wayIn === null) return <span className={className} data-pending="" aria-hidden="true" />;
  return (
    <Link to={wayIn.href} className={className}>
      {wayIn.signedIn ? WAY_IN_LABEL.signedIn : WAY_IN_LABEL.signedOut}
    </Link>
  );
}
