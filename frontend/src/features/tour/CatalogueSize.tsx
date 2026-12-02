import { useEffect } from "react";
import { useCatalogueSize } from "@/api";

interface CatalogueSizeProps {
  termCode: string;
  onSize: (courses: number) => void;
}

/**
 * Reports how many courses the catalogue holds (T4: "Search {live total} courses"), from the same
 * one-row count the rail shows, so the card costs no request of its own once the rail has its
 * figure. Draws nothing; while the count is pending or failed, the card leaves the number out.
 */
export function CatalogueSize({ termCode, onSize }: CatalogueSizeProps) {
  const total = useCatalogueSize(termCode).data;
  useEffect(() => {
    if (total !== undefined) onSize(total);
  }, [total, onSize]);
  return null;
}
