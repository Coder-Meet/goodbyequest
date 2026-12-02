import { Link, Navigate } from "react-router-dom";
import { FullPageLoader } from "@/app/FullPageLoader";
import { OutsideHeader, outsideHeaderLinkClassName } from "@/app/OutsideHeader";
import { routes } from "@/app/routes";
import { useSession } from "@/auth/AuthContext";
import { useDestinationAfterSignIn } from "@/auth/returnTo";
import { ArrowLeftIcon } from "@/components/common/icons";
import { SkipLink } from "@/shell/SkipLink";
import { copy } from "./copy";
import { SignInForm } from "./SignInForm";

const MAIN_ID = "main-content";

/** The page itself (DESIGN-SPEC f, Sign-in): one column, the two numbered steps, one facts line. */
function SignInScreen() {
  return (
    <>
      <SkipLink targetId={MAIN_ID} />
      {/* The prototype's `.auth`: the free height is shared between the header's row and the page's. */}
      <div className="grid min-h-svh grid-cols-[minmax(0,1fr)]">
        {/* The prototype's `.ahead`: "Back to home" on the right, a 44px target (AU-23). */}
        <OutsideHeader home="router">
          <Link to={routes.landing()} className={`${outsideHeaderLinkClassName} gap-1.5`}>
            <ArrowLeftIcon size={16} />
            {copy.backToHome}
          </Link>
        </OutsideHeader>
        <main
          id={MAIN_ID}
          tabIndex={-1}
          className={
            "grid w-full max-w-[720px] gap-[22px] px-margin pb-14 pt-[clamp(40px,9vh,96px)] focus:outline-none " +
            "ml-[clamp(0px,12vw,200px)] max-lg:ml-0 max-tablet:gap-[18px] max-tablet:pt-7"
          }
        >
          <h1 className="type-display max-w-[13ch] text-display-l">{copy.heading}</h1>
          <p className="max-w-[44ch] text-lede text-muted-foreground">{copy.lede}</p>
          <SignInForm />
          <p className="max-w-[64ch] border-t border-border pt-[18px] text-small text-muted-foreground">{copy.facts}</p>
        </main>
      </div>
    </>
  );
}

/**
 * `/auth` (and the old `/sign-in/*` and `/sign-up/*` paths, which the router sends here). With a
 * session it goes straight into the app, replacing this entry: to `?redirect=` when that is a page
 * under /app/, else the chat (AU-02, AU-27). That is also how a successful sign-in leaves, so the
 * page can only ever enter the app with a session (AU-17). While the session loads, the loader
 * shows and the form does not flash (AU-03).
 */
export function Component() {
  const { status } = useSession();
  const destination = useDestinationAfterSignIn();
  if (status === "loading") return <FullPageLoader />;
  if (status === "signedIn") return <Navigate to={destination} replace />;
  return <SignInScreen />;
}
