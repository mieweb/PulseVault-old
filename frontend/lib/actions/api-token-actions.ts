"use server";

import { forbidden, unauthorized } from "next/navigation";
import { getSession } from "@/lib/get-session";

const backendUrl = process.env.BACKEND_URL;
const internalAdminSecret = process.env.INTERNAL_ADMIN_SECRET;

async function requireAdmin() {
  const session = await getSession();
  if (!session?.user) unauthorized();
  const role = session.user.role;
  if (!role || role.toLowerCase() !== "admin") forbidden();
  return session;
}

function getAdminHeaders(withJsonBody = false) {
  if (!internalAdminSecret) {
    throw new Error("INTERNAL_ADMIN_SECRET is not configured");
  }

  const headers: Record<string, string> = {
    "x-internal-admin-secret": internalAdminSecret,
  };

  if (withJsonBody) {
    headers["content-type"] = "application/json";
  }

  return headers;
}

export type AdminApiTokenRow = {
  id: string;
  name: string;
  prefix: string;
  permissions: string[];
  userId: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  user: { id: string; name: string; email: string };
};

export type ListAdminApiTokensResult =
  | { success: true; tokens: AdminApiTokenRow[]; permissions: readonly string[] }
  | { success: false; error: string };

export async function listAdminApiTokens(): Promise<ListAdminApiTokensResult> {
  await requireAdmin();

  if (!backendUrl) {
    return { success: false, error: "BACKEND_URL is not configured" };
  }

  try {
    const response = await fetch(`${backendUrl}/admin/api-tokens`, {
      method: "GET",
      headers: getAdminHeaders(),
      cache: "no-store",
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      return { success: false, error: payload?.error ?? "Failed to fetch API tokens" };
    }

    const payload = (await response.json()) as {
      tokens: AdminApiTokenRow[];
      permissions: readonly string[];
    };

    return {
      success: true,
      tokens: payload.tokens,
      permissions: payload.permissions,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to fetch API tokens",
    };
  }
}

export type CreateAdminApiTokenResult =
  | {
      success: true;
      token: string;
      record: {
        id: string;
        name: string;
        userId: string;
        permissions: string[];
        createdAt: string;
        expiresAt: string | null;
        prefix: string;
      };
    }
  | { success: false; error: string };

export async function createAdminApiToken(input: {
  userId: string;
  name: string;
  permissions: string[];
  expiresAt?: string | null;
}): Promise<CreateAdminApiTokenResult> {
  await requireAdmin();

  if (!backendUrl) {
    return { success: false, error: "BACKEND_URL is not configured" };
  }

  try {
    const response = await fetch(`${backendUrl}/admin/api-tokens`, {
      method: "POST",
      headers: getAdminHeaders(true),
      body: JSON.stringify(input),
      cache: "no-store",
    });

    const payload = (await response.json().catch(() => null)) as
      | {
          token?: string;
          record?: {
            id: string;
            name: string;
            userId: string;
            permissions: string[];
            createdAt: string;
            expiresAt: string | null;
            prefix: string;
          };
          error?: string;
        }
      | null;

    if (!response.ok || !payload?.token || !payload.record) {
      return { success: false, error: payload?.error ?? "Failed to issue API token" };
    }

    return {
      success: true,
      token: payload.token,
      record: payload.record,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to issue API token",
    };
  }
}

export async function revokeAdminApiToken(id: string): Promise<{ success: true } | { success: false; error: string }> {
  await requireAdmin();

  if (!backendUrl) {
    return { success: false, error: "BACKEND_URL is not configured" };
  }

  try {
    const response = await fetch(`${backendUrl}/admin/api-tokens/${id}/revoke`, {
      method: "POST",
      headers: getAdminHeaders(),
      cache: "no-store",
    });

    const payload = (await response.json().catch(() => null)) as { error?: string } | null;

    if (!response.ok) {
      return { success: false, error: payload?.error ?? "Failed to revoke API token" };
    }

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to revoke API token",
    };
  }
}

export async function listTokenUsers(): Promise<
  | { success: true; users: Array<{ id: string; name: string; email: string }> }
  | { success: false; error: string }
> {
  await requireAdmin();

  if (!backendUrl) {
    return { success: false, error: "BACKEND_URL is not configured" };
  }

  try {
    const response = await fetch(`${backendUrl}/admin/api-tokens/users`, {
      method: "GET",
      headers: getAdminHeaders(),
      cache: "no-store",
    });

    const payload = (await response.json().catch(() => null)) as
      | { users?: Array<{ id: string; name: string; email: string }>; error?: string }
      | null;

    if (!response.ok || !payload?.users) {
      return { success: false, error: payload?.error ?? "Failed to list users" };
    }

    return { success: true, users: payload.users };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to list users",
    };
  }
}
