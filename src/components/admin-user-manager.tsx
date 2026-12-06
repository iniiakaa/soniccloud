"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Pencil, Plus, Search, Trash2, X } from "lucide-react";

type AdminUser = {
  id: string;
  email: string;
  displayName: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  _count: { playlists: number; favorites: number };
};

export function AdminUserManager({
  initialUsers,
  currentUserId,
}: {
  initialUsers: AdminUser[];
  currentUserId: string;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState("USER");
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState("");

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState("");
  const [creating, setCreating] = useState(false);

  const filtered = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    setCreating(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: form.get("displayName"),
          email: form.get("email"),
          password: form.get("password"),
          role: form.get("role"),
          isActive: form.get("isActive") === "on",
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Gagal membuat pengguna.");
        return;
      }
      setUsers((prev) => [data.user as AdminUser, ...prev]);
      setMessage(`Pengguna "${data.user.displayName}" berhasil ditambahkan.`);
      formEl.reset();
      setShowCreate(false);
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setCreating(false);
    }
  }

  function startEdit(user: AdminUser) {
    setEditing(user);
    setEditName(user.displayName);
    setEditEmail(user.email);
    setEditRole(user.role);
    setEditActive(user.isActive);
    setEditPassword("");
    setError("");
    setMessage("");
  }

  async function handleUpdate(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setBusyId(editing.id);
    setError("");
    setMessage("");

    try {
      const payload: Record<string, unknown> = {
        displayName: editName,
        email: editEmail,
        role: editRole,
        isActive: editActive,
      };
      if (editPassword.trim()) payload.password = editPassword;

      const response = await fetch(`/api/admin/users/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Gagal memperbarui pengguna.");
        return;
      }
      const updated = data.user as AdminUser;
      setUsers((items) => items.map((item) => (item.id === editing.id ? updated : item)));
      setMessage(`Data "${updated.displayName}" berhasil diperbarui.`);
      setEditing(null);
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setBusyId("");
    }
  }

  async function toggleStatus(user: AdminUser) {
    setBusyId(user.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !user.isActive }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Gagal memperbarui status pengguna.");
        return;
      }
      const updated = data.user as AdminUser;
      setUsers((items) => items.map((item) => (item.id === user.id ? updated : item)));
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setBusyId("");
    }
  }

  async function handleDelete(user: AdminUser) {
    if (!window.confirm(`Hapus pengguna "${user.displayName}" (${user.email}) secara permanen?`)) {
      return;
    }
    setBusyId(user.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/admin/users/${user.id}`, {
        method: "DELETE",
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Gagal menghapus pengguna.");
        return;
      }
      setUsers((items) => items.filter((item) => item.id !== user.id));
      if (editing?.id === user.id) setEditing(null);
      setMessage(`Pengguna "${user.displayName}" telah dihapus.`);
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama, email, atau peran..."
            className="w-full rounded-xl border border-[var(--divider)] bg-[var(--neu-surface-inset)] pl-9 pr-3 py-2 text-sm outline-none"
          />
        </div>
        <button
          type="button"
          className="button button-primary button-small"
          onClick={() => {
            setShowCreate((v) => !v);
            setEditing(null);
            setError("");
          }}
        >
          {showCreate ? <X size={14} /> : <Plus size={14} />}
          {showCreate ? "Tutup Form" : "Tambah Pengguna"}
        </button>
      </div>

      {error && <p className="form-error">{error}</p>}
      {message && <p className="form-success">{message}</p>}

      {showCreate && (
        <form
          className="rounded-2xl border border-[var(--divider)] bg-[var(--page-bg)] p-4 form-stack"
          onSubmit={handleCreate}
        >
          <h3 className="text-sm font-bold text-[var(--text-primary)]">Tambah Pengguna Baru</h3>
          <div className="form-grid">
            <label>
              Nama tampilan
              <input name="displayName" required minLength={2} maxLength={100} placeholder="Nama lengkap" />
            </label>
            <label>
              Email
              <input name="email" type="email" required placeholder="pengguna@email.com" />
            </label>
            <label>
              Password
              <input name="password" type="password" required minLength={8} maxLength={128} placeholder="Minimal 8 karakter" />
            </label>
            <label>
              Peran
              <select name="role" defaultValue="USER">
                <option value="USER">USER</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="checkbox-label">
              <input name="isActive" type="checkbox" defaultChecked />
              Akun langsung aktif
            </label>
            <button className="button button-primary button-small" disabled={creating}>
              {creating ? "Menyimpan..." : "Simpan Pengguna"}
            </button>
          </div>
        </form>
      )}

      {editing && (
        <form
          className="rounded-2xl border border-[var(--key-color)]/35 bg-[var(--page-bg)] p-4 form-stack"
          onSubmit={handleUpdate}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">Edit Pengguna: {editing.email}</h3>
            <button
              type="button"
              className="small-action"
              onClick={() => setEditing(null)}
              aria-label="Batal edit"
            >
              <X size={14} />
            </button>
          </div>
          <div className="form-grid">
            <label>
              Nama tampilan
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                minLength={2}
                maxLength={100}
              />
            </label>
            <label>
              Email
              <input
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                required
              />
            </label>
            <label>
              Peran
              <select
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
                disabled={editing.id === currentUserId}
              >
                <option value="USER">USER</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </label>
            <label>
              Password baru (opsional)
              <input
                type="password"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                minLength={8}
                maxLength={128}
                placeholder="Kosongkan jika tidak diubah"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={editActive}
                disabled={editing.id === currentUserId}
                onChange={(e) => setEditActive(e.target.checked)}
              />
              Akun aktif
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                className="button button-outline button-small"
                onClick={() => setEditing(null)}
              >
                Batal
              </button>
              <button
                className="button button-primary button-small"
                disabled={busyId === editing.id}
              >
                {busyId === editing.id ? "Menyimpan..." : "Simpan Perubahan"}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="table-scroll">
        <table className="simple-table">
          <thead>
            <tr>
              <th>Pengguna</th>
              <th>Peran</th>
              <th>Status</th>
              <th>Kontribusi</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((user) => {
              const isSelf = user.id === currentUserId;
              const isBusy = busyId === user.id;
              return (
                <tr key={user.id}>
                  <td>
                    <b>{user.displayName}</b>
                    {isSelf && <span className="ml-2 text-[10px] text-[var(--key-color)]">(Anda)</span>}
                    <br />
                    <span className="text-muted">{user.email}</span>
                  </td>
                  <td>{user.role}</td>
                  <td>
                    <span
                      className={
                        user.isActive ? "text-[#1f8a5b] font-semibold" : "text-[#b83227] font-semibold"
                      }
                    >
                      {user.isActive ? "Aktif" : "Nonaktif"}
                    </span>
                  </td>
                  <td>
                    {user._count.playlists} playlist · {user._count.favorites} favorit
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        className="small-action"
                        title="Edit pengguna"
                        disabled={isBusy}
                        onClick={() => startEdit(user)}
                      >
                        <Pencil size={13} />
                      </button>
                      {!isSelf && (
                        <>
                          <button
                            className="button button-outline button-small"
                            disabled={isBusy}
                            onClick={() => toggleStatus(user)}
                          >
                            {user.isActive ? "Nonaktifkan" : "Aktifkan"}
                          </button>
                          <button
                            className="small-action"
                            title="Hapus pengguna"
                            disabled={isBusy}
                            onClick={() => handleDelete(user)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!filtered.length && (
              <tr>
                <td colSpan={5} className="text-center text-muted py-6">
                  Tidak ada pengguna yang cocok dengan pencarian.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
