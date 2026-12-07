"use server";

import {
  createObSignIn,
  deleteObSignIn,
  findObUserByUsername,
  getObSiteSettings,
  getObUserById,
  listObOnSite,
  listObSignIns,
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
import type {
  ObSignIn,
  ObSignInInput,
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

    await writeObSession(
      buildObSessionPayload({
        userId: user.id,
        username: user.username,
        role: user.role,
      })
    );

    return {
      ok: true,
      error: null,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        created_at: user.created_at,
        updated_at: user.updated_at,
      },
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
  error: string | null;
}> {
  try {
    const session = await readObSession();
    if (!session) return { user: null, error: null };
    // Safe here (Server Action): re-issue cookie on path `/` for /api/owner-builder/*.
    await writeObSession(session);
    const user = await getObUserById(session.userId);
    return { user, error: null };
  } catch (cause) {
    return {
      user: null,
      error: cause instanceof Error ? cause.message : "Session lookup failed.",
    };
  }
}

/** Explicit cookie refresh for legacy path=/owner-builder sessions. */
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

export async function obGetSiteSettingsAction(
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
  input: Partial<ObSiteSettings> & { site_slug: string }
): Promise<{ settings: ObSiteSettings | null; error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { settings: null, error: auth.error };

  try {
    return await upsertObSiteSettings(input);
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
  siteSlug = OB_DEFAULT_SITE_SLUG
): Promise<{ rows: ObSignIn[]; error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { rows: [], error: auth.error };
  try {
    const rows = await listObOnSite(siteSlug);
    return { rows, error: null };
  } catch (cause) {
    return {
      rows: [],
      error: cause instanceof Error ? cause.message : "Failed to load on-site list.",
    };
  }
}

export async function obListRegisterAction(input: {
  siteSlug?: string;
  fromIso?: string | null;
  toIso?: string | null;
  query?: string | null;
  visitorType?: ObVisitorType | "all" | null;
}): Promise<{ rows: ObSignIn[]; error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { rows: [], error: auth.error };
  try {
    const rows = await listObSignIns(input);
    return { rows, error: null };
  } catch (cause) {
    return {
      rows: [],
      error: cause instanceof Error ? cause.message : "Failed to load register.",
    };
  }
}

export async function obAdminSignOutAction(
  id: string
): Promise<{ error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { error: auth.error };
  try {
    const result = await signOutObById({ id, auto: true });
    return { error: result.error };
  } catch (cause) {
    return {
      error: cause instanceof Error ? cause.message : "Failed to sign out visitor.",
    };
  }
}

export async function obDeleteSignInAction(
  id: string
): Promise<{ error: string | null }> {
  const auth = await requireObSession();
  if (auth.error || !auth.session) return { error: auth.error };
  if (auth.session.role !== "master") {
    return { error: "Only Master can delete sign-in records." };
  }
  try {
    return await deleteObSignIn(id);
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
