"use server";

import {
  createObOwnerAccount,
  createObSignIn,
  deleteObSignIn,
  findObUserByUsername,
  getObSiteSettings,
  getObUserById,
  listObOnSite,
  listObSignIns,
  listObSiteOptions,
  signOutObById,
  signOutObFromGate,
  updateObUserPassword,
  upsertObSiteSettings,
} from "@/lib/owner-builder/db";
import { hashObPassword, verifyObPassword } from "@/lib/owner-builder/passwords";
import {
  buildObSessionPayload,
  clearObSession,
  readObSession,
  writeObSession,
} from "@/lib/owner-builder/session";
import { resolveAuthorizedSiteSlug } from "@/lib/owner-builder/tenant";
import type {
  ObSignIn,
  ObSignInInput,
  ObSiteOption,
  ObSiteSettings,
  ObUser,
  ObVisitorType,
} from "@/lib/owner-builder/types";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

async function requireObSession() {
  const session = await readObSession();
  if (!session) {
    return { session: null, error: "Not authenticated." as const };
  }
  return { session, error: null };
}

function publicUser(user: ObUser): ObUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    site_slug: user.site_slug,
    created_at: user.created_at,
    updated_at: user.updated_at,
  };
}

export async function obLoginAction(input: {
  username: string;
  password: string;
}): Promise<{ ok: boolean; error: string | null; user?: ObUser }> {
  try {
    const username = String(input.username ?? "").trim();
    const password = String(input.password ?? "");
    if (!username || !password) {
      return { ok: false, error: "Username and password are required." };
    }

    const user = await findObUserByUsername(username);
    if (!user || !verifyObPassword(password, user.password_hash)) {
      return { ok: false, error: "Invalid username or password." };
    }

    if (user.role === "owner" && !user.site_slug) {
      return {
        ok: false,
        error: "Owner account is not assigned to a site. Contact Master.",
      };
    }

    await writeObSession(
      buildObSessionPayload({
        userId: user.id,
        username: user.username,
        role: user.role,
        siteSlug: user.role === "owner" ? user.site_slug : OB_DEFAULT_SITE_SLUG,
      })
    );

    return {
      ok: true,
      error: null,
      user: publicUser(user),
    };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : "Login failed.",
    };
  }
}

export async function obLogoutAction(): Promise<{ ok: boolean }> {
  await clearObSession();
  return { ok: true };
}

export async function obGetSessionAction(): Promise<{
  user: ObUser | null;
  siteSlug: string | null;
  error: string | null;
}> {
  try {
    const session = await readObSession();
    if (!session) return { user: null, siteSlug: null, error: null };
    await writeObSession(session);
    const user = await getObUserById(session.userId);
    if (!user) return { user: null, siteSlug: null, error: "User not found." };
    const resolved = resolveAuthorizedSiteSlug(session, session.siteSlug);
    return {
      user: publicUser(user),
      siteSlug: resolved.siteSlug || session.siteSlug,
      error: resolved.error,
    };
  } catch (cause) {
    return {
      user: null,
      siteSlug: null,
      error: cause instanceof Error ? cause.message : "Session lookup failed.",
    };
  }
}

export async function obRefreshSessionCookieAction(): Promise<{
  ok: boolean;
  error: string | null;
}> {
  try {
    const session = await readObSession();
    if (!session) return { ok: false, error: "Not authenticated." };
    await writeObSession(session);
    return { ok: true, error: null };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : "Failed to refresh session.",
    };
  }
}

export async function obListSitesAction(): Promise<{
  sites: ObSiteOption[];
  error: string | null;
}> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { sites: [], error: auth.error };
  if (auth.session.role !== "master") {
    return { sites: [], error: "Only Master can list all sites." };
  }
  try {
    return { sites: await listObSiteOptions(), error: null };
  } catch (cause) {
    return {
      sites: [],
      error: cause instanceof Error ? cause.message : "Failed to list sites.",
    };
  }
}

export async function obSelectSiteAction(siteSlug: string): Promise<{
  siteSlug: string | null;
  error: string | null;
}> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { siteSlug: null, error: auth.error };
  if (auth.session.role !== "master") {
    return { siteSlug: null, error: "Only Master can switch sites." };
  }

  const next = String(siteSlug ?? "").trim();
  if (!next) return { siteSlug: null, error: "Select a site." };

  try {
    const sites = await listObSiteOptions();
    if (!sites.some((site) => site.site_slug === next)) {
      return { siteSlug: null, error: "Site not found." };
    }
    await writeObSession(
      buildObSessionPayload({
        userId: auth.session.userId,
        username: auth.session.username,
        role: "master",
        siteSlug: next,
      })
    );
    return { siteSlug: next, error: null };
  } catch (cause) {
    return {
      siteSlug: null,
      error: cause instanceof Error ? cause.message : "Failed to switch site.",
    };
  }
}

export async function obCreateOwnerAccountAction(input: {
  username: string;
  temporaryPassword: string;
  siteName: string;
  siteAddress?: string | null;
}): Promise<{
  user: ObUser | null;
  settings: ObSiteSettings | null;
  siteSlug: string | null;
  gatePath: string | null;
  error: string | null;
}> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) {
    return { user: null, settings: null, siteSlug: null, gatePath: null, error: auth.error };
  }
  if (auth.session.role !== "master") {
    return {
      user: null,
      settings: null,
      siteSlug: null,
      gatePath: null,
      error: "Only Master can create owner-builder accounts.",
    };
  }

  const username = String(input.username ?? "").trim();
  const temporaryPassword = String(input.temporaryPassword ?? "");
  const siteName = String(input.siteName ?? "").trim();
  if (!username) {
    return {
      user: null,
      settings: null,
      siteSlug: null,
      gatePath: null,
      error: "Username is required.",
    };
  }
  if (temporaryPassword.length < 6) {
    return {
      user: null,
      settings: null,
      siteSlug: null,
      gatePath: null,
      error: "Temporary password must be at least 6 characters.",
    };
  }
  if (!siteName) {
    return {
      user: null,
      settings: null,
      siteSlug: null,
      gatePath: null,
      error: "Site name is required.",
    };
  }

  try {
    const result = await createObOwnerAccount({
      username,
      passwordHash: hashObPassword(temporaryPassword),
      siteName,
      siteAddress: input.siteAddress,
      preferredSlug: `${username}-build`,
    });
    if (result.error || !result.siteSlug) {
      return {
        user: null,
        settings: null,
        siteSlug: null,
        gatePath: null,
        error: result.error || "Failed to create account.",
      };
    }
    return {
      user: result.user,
      settings: result.settings,
      siteSlug: result.siteSlug,
      gatePath: `/owner-builder/gate/${encodeURIComponent(result.siteSlug)}`,
      error: null,
    };
  } catch (cause) {
    return {
      user: null,
      settings: null,
      siteSlug: null,
      gatePath: null,
      error: cause instanceof Error ? cause.message : "Failed to create account.",
    };
  }
}

export async function obGetSiteSettingsAction(
  requestedSiteSlug?: string | null
): Promise<{ settings: ObSiteSettings | null; siteSlug: string | null; error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) {
    return { settings: null, siteSlug: null, error: auth.error };
  }

  const resolved = resolveAuthorizedSiteSlug(auth.session, requestedSiteSlug);
  if (resolved.error || !resolved.siteSlug) {
    return { settings: null, siteSlug: null, error: resolved.error };
  }

  try {
    const settings = await getObSiteSettings(resolved.siteSlug);
    return { settings, siteSlug: resolved.siteSlug, error: null };
  } catch (cause) {
    return {
      settings: null,
      siteSlug: resolved.siteSlug,
      error: cause instanceof Error ? cause.message : "Failed to load site settings.",
    };
  }
}

/** Public gate helper — no admin session required. */
export async function obGetPublicSiteSettingsAction(
  siteSlug = OB_DEFAULT_SITE_SLUG
): Promise<{ settings: ObSiteSettings | null; error: string | null }> {
  try {
    const settings = await getObSiteSettings(siteSlug);
    return { settings, error: null };
  } catch (cause) {
    return {
      settings: null,
      error: cause instanceof Error ? cause.message : "Failed to load site settings.",
    };
  }
}

export async function obSaveSiteSettingsAction(
  input: Partial<ObSiteSettings> & { site_slug?: string }
): Promise<{ settings: ObSiteSettings | null; error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { settings: null, error: auth.error };

  const resolved = resolveAuthorizedSiteSlug(auth.session, input.site_slug);
  if (resolved.error || !resolved.siteSlug) {
    return { settings: null, error: resolved.error };
  }

  try {
    return await upsertObSiteSettings({
      ...input,
      site_slug: resolved.siteSlug,
    });
  } catch (cause) {
    return {
      settings: null,
      error: cause instanceof Error ? cause.message : "Failed to save settings.",
    };
  }
}

export async function obGateSignInAction(
  input: ObSignInInput
): Promise<{ signIn: ObSignIn | null; error: string | null }> {
  try {
    const visitorType = input.visitorType;
    if (!["contractor", "visitor", "delivery"].includes(visitorType)) {
      return { signIn: null, error: "Select a visitor type." };
    }
    if (!input.fullName?.trim()) return { signIn: null, error: "Full name is required." };
    if (!input.companyName?.trim()) {
      return { signIn: null, error: "Company name is required." };
    }
    if (!input.mobileNumber?.trim()) {
      return { signIn: null, error: "Mobile number is required." };
    }
    if (!input.purpose?.trim()) {
      return { signIn: null, error: "Purpose of visit is required." };
    }
    if (!input.inductionAcknowledged) {
      return {
        signIn: null,
        error: "You must acknowledge the site induction before signing in.",
      };
    }
    const signInSignature = input.signInSignature?.trim() || input.signatureData?.trim();
    if (!signInSignature?.startsWith("data:image/")) {
      return { signIn: null, error: "A sign-in signature is required." };
    }
    if (visitorType === "contractor") {
      if (!input.tradeRole?.trim()) {
        return { signIn: null, error: "Trade/role is required for contractors." };
      }
      if (!input.whiteCardNumber?.trim()) {
        return { signIn: null, error: "White Card number is required for contractors." };
      }
      if (!input.emergencyContactName?.trim() || !input.emergencyContactPhone?.trim()) {
        return {
          signIn: null,
          error: "Emergency contact name and phone are required for contractors.",
        };
      }
      if (!input.whiteCardPhotoUrl?.trim() && !input.reuseWhiteCardPhoto) {
        return { signIn: null, error: "White Card photo is required for contractors." };
      }
    }

    return await createObSignIn({ ...input, signInSignature });
  } catch (cause) {
    return {
      signIn: null,
      error: cause instanceof Error ? cause.message : "Sign-in failed.",
    };
  }
}

export async function obGateSignOutAction(input: {
  siteSlug: string;
  mobileNumber?: string | null;
  lastFour?: string | null;
  fullName?: string | null;
  signOutSignature?: string | null;
}): Promise<{ signedOut: number; error: string | null }> {
  try {
    return await signOutObFromGate(input);
  } catch (cause) {
    return {
      signedOut: 0,
      error: cause instanceof Error ? cause.message : "Sign-out failed.",
    };
  }
}

export async function obListOnSiteAction(
  requestedSiteSlug?: string | null
): Promise<{ rows: ObSignIn[]; siteSlug: string | null; error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { rows: [], siteSlug: null, error: auth.error };

  const resolved = resolveAuthorizedSiteSlug(auth.session, requestedSiteSlug);
  if (resolved.error || !resolved.siteSlug) {
    return { rows: [], siteSlug: null, error: resolved.error };
  }

  try {
    const rows = await listObOnSite(resolved.siteSlug);
    return { rows, siteSlug: resolved.siteSlug, error: null };
  } catch (cause) {
    return {
      rows: [],
      siteSlug: resolved.siteSlug,
      error: cause instanceof Error ? cause.message : "Failed to load on-site list.",
    };
  }
}

export async function obListRegisterAction(input: {
  siteSlug?: string | null;
  fromIso?: string | null;
  toIso?: string | null;
  query?: string | null;
  visitorType?: ObVisitorType | "all" | null;
}): Promise<{ rows: ObSignIn[]; siteSlug: string | null; error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { rows: [], siteSlug: null, error: auth.error };

  const resolved = resolveAuthorizedSiteSlug(auth.session, input.siteSlug);
  if (resolved.error || !resolved.siteSlug) {
    return { rows: [], siteSlug: null, error: resolved.error };
  }

  try {
    const rows = await listObSignIns({
      ...input,
      siteSlug: resolved.siteSlug,
    });
    return { rows, siteSlug: resolved.siteSlug, error: null };
  } catch (cause) {
    return {
      rows: [],
      siteSlug: resolved.siteSlug,
      error: cause instanceof Error ? cause.message : "Failed to load register.",
    };
  }
}

export async function obAdminSignOutAction(
  id: string,
  requestedSiteSlug?: string | null
): Promise<{ error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { error: auth.error };

  const resolved = resolveAuthorizedSiteSlug(auth.session, requestedSiteSlug);
  if (resolved.error || !resolved.siteSlug) return { error: resolved.error };

  try {
    const result = await signOutObById({
      id,
      siteSlug: resolved.siteSlug,
      auto: true,
    });
    return { error: result.error };
  } catch (cause) {
    return {
      error: cause instanceof Error ? cause.message : "Failed to sign out visitor.",
    };
  }
}

export async function obDeleteSignInAction(
  id: string,
  requestedSiteSlug?: string | null
): Promise<{ error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { error: auth.error };
  if (auth.session.role !== "master") {
    return { error: "Only Master can delete sign-in records." };
  }

  const resolved = resolveAuthorizedSiteSlug(auth.session, requestedSiteSlug);
  if (resolved.error || !resolved.siteSlug) return { error: resolved.error };

  try {
    return await deleteObSignIn({ id, siteSlug: resolved.siteSlug });
  } catch (cause) {
    return {
      error: cause instanceof Error ? cause.message : "Failed to delete record.",
    };
  }
}

export async function obChangePasswordAction(input: {
  currentPassword?: string;
  newPassword: string;
  targetUsername?: string | null;
}): Promise<{ error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { error: auth.error };

  const newPassword = String(input.newPassword ?? "");
  if (newPassword.length < 6) {
    return { error: "New password must be at least 6 characters." };
  }

  try {
    const targetUsername = String(input.targetUsername ?? "").trim();
    let target = await findObUserByUsername(auth.session.username);

    if (targetUsername && targetUsername.toLowerCase() !== auth.session.username.toLowerCase()) {
      if (auth.session.role !== "master") {
        return { error: "Only Master can reset another user's password." };
      }
      target = await findObUserByUsername(targetUsername);
      if (target?.role === "owner") {
        const resolved = resolveAuthorizedSiteSlug(auth.session, target.site_slug);
        if (resolved.error || resolved.siteSlug !== target.site_slug) {
          return { error: "Switch to that owner's site before resetting their password." };
        }
      }
    } else {
      const currentPassword = String(input.currentPassword ?? "");
      if (!target || !verifyObPassword(currentPassword, target.password_hash)) {
        return { error: "Current password is incorrect." };
      }
    }

    if (!target) return { error: "User not found." };

    return await updateObUserPassword({
      userId: target.id,
      passwordHash: hashObPassword(newPassword),
    });
  } catch (cause) {
    return {
      error: cause instanceof Error ? cause.message : "Failed to change password.",
    };
  }
}

/** Master resets the owner assigned to the currently selected site. */
export async function obResetSelectedOwnerPasswordAction(input: {
  newPassword: string;
  siteSlug?: string | null;
}): Promise<{ error: string | null; username: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { error: auth.error, username: null };
  if (auth.session.role !== "master") {
    return { error: "Only Master can reset owner passwords.", username: null };
  }

  const newPassword = String(input.newPassword ?? "");
  if (newPassword.length < 6) {
    return { error: "New password must be at least 6 characters.", username: null };
  }

  const resolved = resolveAuthorizedSiteSlug(auth.session, input.siteSlug);
  if (resolved.error || !resolved.siteSlug) {
    return { error: resolved.error, username: null };
  }

  try {
    const sites = await listObSiteOptions();
    const site = sites.find((row) => row.site_slug === resolved.siteSlug);
    const username = site?.owner_username;
    if (!username) {
      return { error: "No owner account is linked to this site.", username: null };
    }
    const target = await findObUserByUsername(username);
    if (!target || target.role !== "owner") {
      return { error: "Owner account not found.", username: null };
    }
    const result = await updateObUserPassword({
      userId: target.id,
      passwordHash: hashObPassword(newPassword),
    });
    return { error: result.error, username: target.username };
  } catch (cause) {
    return {
      error: cause instanceof Error ? cause.message : "Failed to reset password.",
      username: null,
    };
  }
}
