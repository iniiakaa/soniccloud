import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { UploadForm } from "@/components/upload-form";

type GenreItem = { id: string; name: string };
type MySong = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  rejectionReason: string | null;
};

export const dynamic = "force-dynamic";

export default async function UploadPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const [genresRes, mySongsRes] = await Promise.all([
    fetchGoApi<GenreItem[]>("/api/genres"),
    fetchGoApi<MySong[]>("/api/songs/mine"),
  ]);
  const genres = genresRes.data ?? [];
  const mySongs = (mySongsRes.data ?? []).slice(0, 10);

  return (
    <>
      <h1 className="page-title">Upload musik</h1>
      <p className="page-subtitle">
        Unggah musik yang kamu miliki atau yang telah mendapat izin penggunaan.
      </p>
      <div className="panel">
        <h2 className="panel-title">Informasi lagu</h2>
        <UploadForm genres={genres} />
      </div>
      <div className="panel">
        <h2 className="panel-title">Unggahan saya</h2>
        {mySongs.length ? (
          mySongs.map((song) => (
            <div className="data-row" key={song.id}>
              <div>
                <b>{song.title}</b>
                <p className="text-xs text-muted">
                  {new Date(song.createdAt).toLocaleDateString("id-ID")}
                  {song.rejectionReason ? ` · ${song.rejectionReason}` : ""}
                </p>
              </div>
              <span className="status-pill">{song.status}</span>
            </div>
          ))
        ) : (
          <p className="muted-note">Belum ada lagu yang diunggah.</p>
        )}
      </div>
    </>
  );
}
