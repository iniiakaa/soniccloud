import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { AdminGenreManager } from "@/components/admin-genre-manager";

type AdminGenre = {
  id: string;
  name: string;
  description: string | null;
  _count: { songs: number };
};

export const dynamic = "force-dynamic";

export default async function AdminGenresPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ADMIN") redirect("/");

  const res = await fetchGoApi<AdminGenre[]>("/api/admin/genres");
  const genres = res.data ?? [];

  return (
    <>
      <h1 className="page-title">Kelola genre</h1>
      <p className="page-subtitle">
        Tambah dan hapus kategori musik. Genre yang masih digunakan tidak dapat dihapus.
      </p>
      <div className="panel">
        <AdminGenreManager initialGenres={genres} />
      </div>
    </>
  );
}
