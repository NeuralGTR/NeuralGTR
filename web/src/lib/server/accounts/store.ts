import "server-only";

/**
 * The accounts store, in one import: users, sign-in and sessions, invites, usage and admin actions.
 * Each part lives in its own module next to this one.
 */
export {
  AccountError, SESSION_DAYS, SESSION_MAX_DAYS, MFA_FIRST, ADMIN_IDLE_MS, ADMIN_MAX_MS, staffRoleOf, toPublic, USER_SELECT, passkeyCount,
  utcDay, DEFAULT_SETTINGS, getSettings, updateSettings, cleanLimit, audit, auditEntries, securityActivity, type UserRow, type Client,
} from "./core";
export {
  getUser, getUserByEmail, adminEmails, createUser, updateProfile, changeEmail, requirePassword, requireReauth, changePassword,
  checkNewPassword, deleteOwnAccount, createResetToken, requestPasswordReset, SELF_RESET_HOURS, resetTokenUser, resetPassword, sendEmailConfirmation,
  confirmEmail, CONFIRM_HOURS, type CreateUserInput,
} from "./users";
export {
  googleConfig, googleEnabled, googleLinkFor, startGoogle, finishGoogle, completeGoogle, linkGoogle, unlinkGoogle,
  GoogleError, GOOGLE_METHOD, GOOGLE_STATE_MINUTES, assertGoogleAllowed,
  type GoogleConfig, type GoogleOutcome, type GooglePurpose, type OAuthState,
} from "./google";
export {
  signIn, assertCanSignIn, STRONG_METHODS, EXTENSION_METHOD, CLI_METHOD, BEARER_METHODS, DESKTOP_METHOD, hasExtensionSession, startSession, completeMfa, recentFailures, userForSession, endSession, listSessions,
  revokeSessions, rotateSession, secureSessions, revokeSession, markReauthenticated, recentlyReauthenticated, REAUTH_MINUTES, beginTotpSetup, enableTotp, disableTotp, regenerateRecoveryCodes,
  recoveryCodesLeft, type SignInResult,
} from "./auth";
export { createInvite, listInvites, revokeInvite } from "./invites";
export { limitFor, requestsToday, recordRequest, recordTokens, usageSummary } from "./usage";
export { botCheckSiteKey, requireHuman } from "./bot-check";
export { adminUpdateUser, adminDeleteUser, sweepExpired, type AdminPatch } from "./user-admin";
