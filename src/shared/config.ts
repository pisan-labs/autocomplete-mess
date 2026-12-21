/**
 * Optional HintWise sign-in (owner, 21 December 2026). Off until PManager has
 * added "autocomplete-mess" to the platform's sign-in allow-list
 * (EXTERNAL_APP_LABELS) and redeployed sign-in-link and delete-account, each
 * with the owner's yes (DEPLOY.md, "Turning on sign-in"). Read by the page
 * (show the buttons) and by the function (accept sessions), so one change
 * turns both on.
 */
export const SIGN_IN_ENABLED = false;
