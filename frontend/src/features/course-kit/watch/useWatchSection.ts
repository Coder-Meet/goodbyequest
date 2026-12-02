import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { type ApiError, isApiError, queryKeys, type Term, useApiClient, useWatchlist } from "@/api";
// The data layer's own `useAddToWatchlist` toasts every failure with the server's sentence, which
// for `term_mismatch` names the term by its code (G-14). Until it can be told to stay quiet,
// the kit sends the same request itself and words each outcome.
import { addToWatchlist } from "@/api/endpoints/watchlist";
import { routes } from "@/app/routes";
import { limits } from "@/content/limits";
import type { Section } from "@/domain/section";
import { notify } from "@/lib/notify";
import { sectionName } from "../lib/sectionText";
import { type WatchState, watchStateFor } from "../lib/watch";

export interface WatchSection {
  /** What the row offers: Watch, Watching (and the alert), or nothing (DESIGN-SPEC m.3). */
  stateFor: (section: Section) => WatchState;
  /**
   * Puts a full section on the term's watchlist (CO-34) and reports the outcome in one toast. A
   * second call while one is on its way is ignored (CO-35). It stays pending until the watchlist
   * shows the section, so the button turns into "Watching" without flickering back to "Watch".
   */
  watch: (section: Section) => void;
  isPending: (classNumber: number) => boolean;
}

type WatchOutcome = "added" | "alreadyWatching";

export function useWatchSection(term: Term): WatchSection {
  const watchlist = useWatchlist(term.code);
  const api = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const inFlight = useRef(new Set<number>());
  const [pending, setPending] = useState<ReadonlySet<number>>(() => new Set());

  const { mutateAsync } = useMutation<WatchOutcome, ApiError, Section>({
    mutationFn: async (section) => {
      try {
        await addToWatchlist(api, { section_id: section.classNumber, course_id: section.courseId, term_code: term.code });
        return "added";
      } catch (error) {
        if (isApiError(error) && error.kind === "conflict") return "alreadyWatching";
        throw error;
      }
    },
    meta: { silent: true },
  });

  const watch = useCallback(
    (section: Section) => {
      const { classNumber } = section;
      if (inFlight.current.has(classNumber)) return;
      inFlight.current.add(classNumber);
      setPending(new Set(inFlight.current));
      const name = sectionName(section);
      void (async () => {
        try {
          const outcome = await mutateAsync(section);
          await queryClient.invalidateQueries({ queryKey: queryKeys.watchlist(term.code) }, { cancelRefetch: false });
          if (outcome === "added") {
            notify.success(`Added ${name} to your watchlist.`, {
              action: { label: "Open watchlist", onClick: () => navigate(routes.watchlist()) },
            });
          } else {
            notify.info(`${name} is already on your watchlist.`);
          }
        } catch (error) {
          if (isApiError(error) && error.kind === "validation" && error.code === "term_mismatch") {
            notify.error(`${name} isn’t offered in ${term.label}, so it can’t be watched.`);
          } else {
            // A full watchlist is a `quota` error carrying the server's own sentence.
            notify.error(error);
          }
        } finally {
          inFlight.current.delete(classNumber);
          setPending(new Set(inFlight.current));
        }
      })();
    },
    [mutateAsync, navigate, queryClient, term.code, term.label],
  );

  const items = watchlist.data;
  const stateFor = useCallback(
    // Until the watchlist has answered, a watched section cannot be told from an unwatched one.
    (section: Section): WatchState => (watchlist.isPending ? { kind: "none" } : watchStateFor(section, items ?? [], limits.watchlistPerTerm)),
    [items, watchlist.isPending],
  );

  return { stateFor, watch, isPending: (classNumber) => pending.has(classNumber) };
}
