/**
 * Optional HintWise sign-in (owner, 21 December 2026). Switched on with the
 * fixes it waited for (review of main, AM.10 and AM.16) on the owner's word,
 * 22 December 2026, given in PManager's session: "Deploy asap with login".
 * Email codes and account deletion also need "autocomplete-mess" on the
 * platform's sign-in allow-list (EXTERNAL_APP_LABELS), which is PManager's
 * (DEPLOY.md, "Turning on sign-in"). Read by the page (show the buttons), by
 * the function (accept sessions) and by csp.ts (the policy sign-in needs), so
 * one change turns all three on.
 */
export const SIGN_IN_ENABLED = true;
