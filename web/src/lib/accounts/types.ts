/**
 * Shapes the account and admin routes send to the browser (docs/product/accounts.md). Only what the
 * UI needs: never password hashes, TOTP secrets or session tokens.
 */

import type { AccountFeatures } from "@/lib/accounts/features";
import type { AllowanceStatus } from "./allowance";

/** `NEURALGTR_ACCOUNTS`: off (no accounts, the default), optional (guests can chat), required. */
export type AccountsMode = "off" | "optional" | "required";

import type { StaffRole } from "./permissions";

export type { StaffRole };
export type Role = "user" | "admin";
export type UserStatus = "active" | "suspended";
/** Who may create an account: anyone, only people with an invite code, or no one (admins add people). */
export type SignupMode = "open" | "invite" | "closed";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  /** `admin` = staff: may sign in to the admin console. `staffRole` says how much it may do there. */
  role: Role;
  /** Null for everyone who is not staff (docs/product/accounts.md#staff-roles). */
  staffRole: StaffRole | null;
  status: UserStatus;
  twoFactor: boolean;
  /** How many passkeys the account has (docs/product/accounts.md#passkeys). */
  passkeys: number;
  /** A Google account is connected (docs/product/accounts.md#google-sign-in). */
  google: boolean;
  /** False for an account made with Google (or by staff before it set one), which signs in another way. */
  hasPassword: boolean;
  /** The account has confirmed its email address (docs/product/mail.md#confirming-the-address). */
  emailVerified: boolean;
  createdAt: number;
}

/** A passkey on the account, as Settings shows it (never the key itself). */
export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  /** Synced by a password manager or platform (iCloud Keychain, Google Password Manager…), not tied to one device. */
  synced: boolean;
  backedUp: boolean;
}

export interface SessionInfo {
  mode: AccountsMode;
  /** This browser's switches in Settings → Your data (lib/accounts/features.ts); NeuralGTR Desktop keeps its own. */
  features?: AccountFeatures;
  user: PublicUser | null;
  signup: SignupMode;
  /** Admin-set message shown above the chat, or "". */
  announcement: string;
  /** Guests are asked to sign up after every this many messages; 0 = never. */
  signupPromptEvery: number;
  /** Where admins open the admin console ("/admin", its own host's URL), or null when there is no link. */
  adminUrl?: string | null;
  /** On the admin console: the product's address, for links back to it ("" on one host). */
  appUrl?: string;
  /** True on the admin console's own host (NEURALGTR_SURFACE=admin). */
  console?: boolean;
  /** Sign-in with Google is set up on this server (`NEURALGTR_GOOGLE_CLIENT_ID` and secret), and this isn't the console. */
  google?: boolean;
  /**
   * The signed-in account has the browser extension signed in (a live extension session), in this browser or
   * another, so a chat can tell "not set up" from "not connected to this page" (docs/product/browser-extension.md).
   */
  extension?: boolean;
  /** This server sends account email (docs/product/mail.md), so the sign-in page offers "Forgot password?". */
  mail?: boolean;
  /** Projects can be shared with other accounts here (docs/product/sharing.md#shared-projects; false on an older server or the admin console). */
  sharedProjects?: boolean;
  /** Provider connections can be shared with other accounts here (docs/product/sharing.md#shared-models; false on an older server or the admin console). */
  sharedModels?: boolean;
  /** The New cloud computer screen is offered here (docs/product/cloud-coding.md; NEURALGTR_CLOUD_CODING=on). */
  cloudCoding?: boolean;
  /**
   * The Turnstile site key when sign-up and "Forgot password?" ask for the bot check (docs/product/accounts.md#bot-check),
   * or null when it is off.
   */
  botCheck?: string | null;
}

export interface DeviceSession {
  id: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  ip: string;
  userAgent: string;
  /** A sign-in to the admin console (its own host), not to the product. */
  admin?: boolean;
  /** How this session signed in: password, totp, recovery, passkey or google ("" or absent for older sessions). */
  method?: string;
  current: boolean;
}

export interface UsageDay {
  day: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
}

export interface UsageSummary {
  /** Model requests today (UTC) and the daily limit (null = unlimited). */
  today: number;
  limit: number | null;
  /** The usage allowance right now (lib/accounts/allowance.ts); null when none applies (admins, accounts off). */
  allowance: AllowanceStatus | null;
  days: UsageDay[];
  totals: { requests: number; promptTokens: number; completionTokens: number };
}

export interface AccountDetails {
  user: PublicUser;
  sessions: DeviceSession[];
  usage: UsageSummary;
  recoveryCodesLeft: number;
  passkeys: PasskeyInfo[];
  /** The linked Google account, when there is one (docs/product/accounts.md#google-sign-in). */
  googleLink: { email: string; linkedAt: number; lastUsedAt: number | null } | null;
  passwordChangedAt: number | null;
  /** This server sends account email, so an unconfirmed address can be sent a link (docs/product/mail.md#confirming-the-address). */
  mail: boolean;
  /** Where this admin opens the admin console, or null (not an admin, or no link on this host). */
  adminUrl?: string | null;
}

/** One entry of the account's own security activity (GET /api/account/activity). */
export interface SecurityEvent {
  id: number;
  at: number;
  /** An audit action: auth.login, auth.login_failed, account.password_change, admin.user_update... */
  action: string;
  ip: string;
  /** The kind of device, e.g. "Chrome on macOS" (sign-ins). */
  device?: string;
  /** How it signed in: password, totp, recovery, passkey or google. */
  method?: string;
  /** A sign-in from a kind of device the account hadn't used in 180 days. */
  newDevice?: boolean;
  /** Done by NeuralGTR staff, not the account itself. */
  byStaff: boolean;
}

export interface AuditEntry {
  id: number;
  at: number;
  action: string;
  actor: { id: string; email: string } | null;
  target: { id: string; email: string } | null;
  ip: string;
  detail: Record<string, unknown>;
}

export interface AdminUserRow extends PublicUser {
  lastSeenAt: number | null;
  lastLoginAt: number | null;
  dailyLimit: number | null;
  suspendedReason: string;
  requestsToday: number;
  requestsTotal: number;
  tokensTotal: number;
}

export interface AdminUserDetail {
  user: AdminUserRow;
  sessions: DeviceSession[];
  usage: UsageSummary;
  models: { model: string; requests: number; tokens: number }[];
  audit: AuditEntry[];
}

export interface AdminStats {
  users: { total: number; new7d: number };
  active: { day: number; week: number; month: number };
  /** Shared chats on the server and reports waiting for an admin (docs/product/sharing.md). */
  shared: { chats: number; openReports: number };
  requests: { today: number; week: number; month: number };
  tokens: { month: number };
  /** Last 30 days (UTC), oldest first. */
  daily: { day: string; requests: number; tokens: number; signups: number; activeUsers: number }[];
  models: { model: string; requests: number; tokens: number }[];
  topUsers: { id: string; email: string; requests: number; tokens: number }[];
}

export interface Invite {
  code: string;
  note: string;
  createdAt: number;
  expiresAt: number | null;
  maxUses: number;
  uses: number;
  revoked: boolean;
  createdBy: string | null;
}

export interface AdminSettings {
  signup: SignupMode;
  /** Model requests per user per day; null = unlimited. A user's own limit overrides it. */
  dailyLimit: number | null;
  announcement: string;
  /** Guests are asked (optionally) to sign up or sign in after every this many messages; 0 = never. */
  signupPromptEvery: number;
  /** Chat messages per account (guests: per IP) per minute; 0 = no limit. */
  perMinute: number;
  /** Replies one account (guests: one IP) may stream at the same time; 0 = no limit. */
  concurrent: number;
  /**
   * The usage allowance (docs/product/accounts.md#usage-allowance), in minutes of model time on our own models:
   * per account in any 5 hours, per account in any 7 days, and per guest network in any 5 hours. 0 = off.
   */
  allowanceWindow: number;
  allowanceWeek: number;
  guestWindow: number;
  /** Hours of model time per UTC month for everyone together; past 80% guests stop, at 100% accounts too. null = off. */
  siteMonthHours: number | null;
  /** Days a new desktop release takes to reach every copy (lib/desktop/rollout.ts); 0 = everyone at once. */
  updateRolloutDays: number;
  /** The desktop release an admin sent to everyone at once (Release to everyone now), or null. */
  updateReleasedToAll: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** The Staff page (docs/product/admin.md#staff): everyone on staff, and who is signed in to the console. */
export interface StaffOverview {
  /** True when the console runs on its own host with its own sessions; false on one host. */
  separateHost: boolean;
  staff: (PublicUser & { staffRole: StaffRole; lastSeenAt: number | null; sessions: number })[];
  sessions: {
    id: string;
    user: { id: string; email: string };
    createdAt: number;
    lastSeenAt: number;
    expiresAt: number;
    ip: string;
    userAgent: string;
    method?: string;
    current: boolean;
  }[];
}
