import { Link } from "react-router-dom";
import { brand } from "@/content/brand";
import { NotFoundBody } from "./NotFoundBody";
import { OutsideHeader, outsideHeaderLinkClassName } from "./OutsideHeader";
import { routes } from "./routes";

/**
 * The 404 outside the app shell (SH-12; DESIGN-SPEC m.8, `states-not-found`): the sign-in page's
 * header with Sign in on the right, the way home, and the non-affiliation line under the row. The
 * page's name is its h1 for screen readers and the tab; the line drawn large is the body's h2.
 */
export function SiteNotFound({ address }: { address: string }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <OutsideHeader home="router">
        <Link to={routes.auth()} className={outsideHeaderLinkClassName}>
          Sign in
        </Link>
      </OutsideHeader>
      <main className="w-full max-w-[1440px]">
        <h1 className="sr-only">Page not found</h1>
        <NotFoundBody address={address} way={{ to: routes.landing(), label: "Back to home" }} alternative={{ to: routes.auth(), label: "Sign in" }}>
          <p className="text-small text-muted-foreground">{brand.name} is not affiliated with the University of Waterloo.</p>
        </NotFoundBody>
      </main>
    </div>
  );
}
