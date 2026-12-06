import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { AdminUserManager } from "@/components/admin-user-manager";

type AdminUser = {
  id: string;
  email: string;
  displayName: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  _count: { playlists: number; favorites: number };
};

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ADMIN") redirect("/");

  const res = await fetchGoApi<AdminUser[]>("/api/admin/users");
  const users = res.data ?? [];

  return (
    <>
      <h1 className="page-title">Kelola pengguna</h1>
      <p className="page-subtitle">
        Pantau akun pengguna dan ubah status akun jika diperlukan.
      </p>
      <div className="panel">
        <AdminUserManager initialUsers={users} currentUserId={user.id} />
      </div>
    </>
  );
}
