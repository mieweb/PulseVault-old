export const API_TOKEN_PERMISSIONS = ["issue_view", "upload"] as const;

export type ApiTokenPermission = (typeof API_TOKEN_PERMISSIONS)[number];

export function isApiTokenPermission(value: string): value is ApiTokenPermission {
  return API_TOKEN_PERMISSIONS.includes(value as ApiTokenPermission);
}

export function normalizeApiTokenPermissions(input: string[]): ApiTokenPermission[] {
  const unique = Array.from(new Set(input));
  if (unique.some((permission) => !isApiTokenPermission(permission))) {
    throw new Error("Invalid permissions provided");
  }
  return unique as ApiTokenPermission[];
}
