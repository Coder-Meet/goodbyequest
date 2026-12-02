import type { UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type ApiError, type Term, useEnsureDefaultSchedule, useSchedules } from "@/api";
import type { Schedule } from "@/domain/schedule";
import { chooseActiveSchedule, parseScheduleParam } from "../lib/active";
import { rememberActiveSchedule, useRememberedSchedule } from "../stores/scheduleUiStore";

export interface ActiveSchedule {
  /** The term's schedules (SC-01), newest first. */
  schedules: UseQueryResult<Schedule[], ApiError>;
  /** Null while loading, on error, and while the first schedule is being made. */
  active: Schedule | null;
  select: (scheduleId: number) => void;
  /** Making the term's first schedule failed (SC-02); `retryFirst` tries again. */
  firstScheduleError: ApiError | null;
  retryFirst: () => void;
}

const SCHEDULE_PARAM = "schedule";

/**
 * The term's schedules and the one on screen (SC-01 to SC-04, SC-15). An empty term gets one
 * schedule named after it, once, through the data layer's single-flight guard, which the
 * add-to-schedule flow shares (SC-03). The choice is remembered per term, and `?schedule=` wins.
 */
export function useActiveSchedule(term: Term): ActiveSchedule {
  const schedules = useSchedules(term.code);
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = parseScheduleParam(searchParams.get(SCHEDULE_PARAM));
  const remembered = useRememberedSchedule(term.code);
  const [previous, setPrevious] = useState<number | null>(null);
  const active = schedules.data === undefined ? null : chooseActiveSchedule(schedules.data, { requested, remembered, previous });
  const activeId = active?.id ?? null;

  useEffect(() => {
    if (activeId === null) return;
    setPrevious(activeId);
    rememberActiveSchedule(term.code, activeId);
  }, [activeId, term.code]);

  const ensure = useEnsureDefaultSchedule(term.code);
  const { mutate: ensureFirst, status: ensureStatus, error: ensureError, reset: resetEnsure } = ensure;
  const isEmpty = schedules.isSuccess && schedules.data.length === 0;
  useEffect(() => {
    // A failed attempt waits for Retry instead of trying again on every render.
    if (isEmpty && ensureStatus !== "pending" && ensureStatus !== "error") ensureFirst({ name: term.label });
  }, [isEmpty, ensureStatus, ensureFirst, term.label]);

  const select = useCallback(
    (scheduleId: number) => {
      rememberActiveSchedule(term.code, scheduleId);
      setSearchParams(
        (params) => {
          params.set(SCHEDULE_PARAM, String(scheduleId));
          return params;
        },
        { replace: true },
      );
    },
    [term.code, setSearchParams],
  );

  return {
    schedules,
    active,
    select,
    firstScheduleError: isEmpty && ensureStatus === "error" ? ensureError : null,
    retryFirst: resetEnsure,
  };
}
