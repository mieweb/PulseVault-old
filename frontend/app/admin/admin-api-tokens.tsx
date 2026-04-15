"use client";

import { type FormEvent, useEffect, useMemo, useState, useTransition } from "react";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createAdminApiToken,
  listAdminApiTokens,
  listTokenUsers,
  revokeAdminApiToken,
  type AdminApiTokenRow,
} from "@/lib/actions/api-token-actions";
import { API_TOKEN_PERMISSIONS } from "@/lib/constants/api-token-permissions";

export default function AdminApiTokens() {
  const [users, setUsers] = useState<Array<{ id: string; name: string; email: string }>>([]);
  const [tokens, setTokens] = useState<AdminApiTokenRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [name, setName] = useState("");
  const [userId, setUserId] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(["upload"]);
  const [oneTimeToken, setOneTimeToken] = useState<string | null>(null);

  const selectedUser = useMemo(
    () => users.find((user) => user.id === userId) ?? null,
    [users, userId]
  );

  const refresh = () => {
    setLoading(true);
    Promise.all([listTokenUsers(), listAdminApiTokens()])
      .then(([usersResult, tokensResult]) => {
        if (usersResult.success) {
          setUsers(usersResult.users);
          if (!userId && usersResult.users.length > 0) {
            setUserId(usersResult.users[0].id);
          }
        } else {
          setError(usersResult.error);
        }

        if (tokensResult.success) {
          setTokens(tokensResult.tokens);
        } else {
          setError(tokensResult.error);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    refresh();
  }, []);

  const onTogglePermission = (permission: string) => {
    setSelectedPermissions((prev) => {
      if (prev.includes(permission)) {
        return prev.filter((value) => value !== permission);
      }
      return [...prev, permission];
    });
  };

  const onCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError("Token name is required");
      return;
    }

    if (!userId) {
      setError("User is required");
      return;
    }

    if (selectedPermissions.length === 0) {
      setError("At least one permission is required");
      return;
    }

    startTransition(async () => {
      const result = await createAdminApiToken({
        userId,
        name,
        permissions: selectedPermissions,
      });

      if (!result.success) {
        setError(result.error);
        return;
      }

      setOneTimeToken(result.token);
      setName("");
      refresh();
    });
  };

  const onCopy = async () => {
    if (!oneTimeToken) return;
    await navigator.clipboard.writeText(oneTimeToken);
    toast.success("Token copied to clipboard");
  };

  const onRevoke = (id: string) => {
    startTransition(async () => {
      const result = await revokeAdminApiToken(id);
      if (!result.success) {
        setError(result.error);
        return;
      }
      refresh();
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-5 w-5" />
          API Tokens
        </CardTitle>
        <CardDescription>
          Create scoped tokens for individual users. Raw token values are shown once and cannot be retrieved later.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {oneTimeToken && (
          <Card className="border-amber-500/50 bg-amber-500/5">
            <CardHeader>
              <CardTitle className="text-base">One-time token reveal</CardTitle>
              <CardDescription>
                Copy this token now. It will never be shown again.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input className="font-mono" value={oneTimeToken} readOnly />
                <Button variant="outline" size="icon" onClick={onCopy} title="Copy token">
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Store this securely. For security reasons, only the hash is stored in the database.
              </p>
              <Button variant="secondary" onClick={() => setOneTimeToken(null)}>
                Dismiss
              </Button>
            </CardContent>
          </Card>
        )}

        <form onSubmit={onCreate} className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="token-name">Token name</Label>
            <Input
              id="token-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. PulseCam Upload Token"
              disabled={pending}
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="token-user">User</Label>
            <select
              id="token-user"
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
              disabled={pending}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {users.length === 0 && <option value="">No users available</option>}
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} ({user.email})
                </option>
              ))}
            </select>
            {selectedUser && (
              <p className="text-xs text-muted-foreground">Selected user: {selectedUser.name} ({selectedUser.email})</p>
            )}
          </div>

          <div className="space-y-2">
            <Label>Permissions</Label>
            <div className="space-y-2">
              {API_TOKEN_PERMISSIONS.map((permission) => (
                <label key={permission} className="flex items-center gap-2 text-sm text-card-foreground">
                  <Checkbox
                    checked={selectedPermissions.includes(permission)}
                    onCheckedChange={() => onTogglePermission(permission)}
                    disabled={pending}
                  />
                  {permission}
                </label>
              ))}
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button type="submit" disabled={pending}>
            {pending ? "Issuing…" : <><Plus className="h-4 w-4" />Issue token</>}
          </Button>
        </form>

        <div>
          <h4 className="text-sm font-medium text-card-foreground mb-2">Issued tokens</h4>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : tokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">No tokens issued yet.</p>
          ) : (
            <div className="rounded-md border border-border overflow-hidden">
              {tokens.map((token) => {
                const status = token.revokedAt
                  ? "Revoked"
                  : token.expiresAt && new Date(token.expiresAt).getTime() < Date.now()
                    ? "Expired"
                    : "Active";

                return (
                  <div key={token.id} className="px-4 py-4 border-b border-border last:border-b-0 flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-card-foreground truncate">{token.name}</p>
                      <p className="text-sm text-muted-foreground truncate">
                        {token.user.name} ({token.user.email})
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Permissions: {token.permissions.join(", ")} · Created {new Date(token.createdAt).toLocaleDateString()} · Last used {token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : "Never"}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">Status: {status}</p>
                    </div>
                    {!token.revokedAt && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => onRevoke(token.id)}
                        disabled={pending}
                      >
                        <Trash2 className="h-4 w-4" />
                        Revoke
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
