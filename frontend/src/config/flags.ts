export interface FeatureFlags {
  /**
   * The Schedule AI panel on the Schedule page. On since the backend fixes for BE-01 and BE-02
   * went live (2026-11-19); kept as a flag so the panel can be turned off without a code change
   * elsewhere (FRONTEND-MAP Q17).
   */
  readonly scheduleAi: boolean;
}

export const flags: FeatureFlags = {
  scheduleAi: true,
};
