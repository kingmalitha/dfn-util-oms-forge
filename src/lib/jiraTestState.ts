/** Outcome of the latest JIRA "Test connection" in this session (undefined: not tested yet). Kept apart to avoid an import cycle. */
let jiraTested: boolean | undefined;
export const setJiraTestResult = (ok: boolean): void => {
  jiraTested = ok;
};
export const getJiraTestResult = (): boolean | undefined => jiraTested;
