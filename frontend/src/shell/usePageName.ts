import { useMatches } from "react-router-dom";
import { titleFromMatches } from "@/app/titles";
import { brand } from "@/content/brand";

/**
 * The page's name for the phone header (DESIGN-SPEC e): the route's own title, as the browser tab
 * has it ("Schedule", "CS 135", "Page not found"), not a page's longer name for the tab.
 */
export function usePageName(): string {
  return titleFromMatches(useMatches()) ?? brand.name;
}
