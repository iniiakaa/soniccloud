import { fetchGoApi } from "@/lib/go-api";
import { ArtistProfileView, type ArtistProfileData } from "@/components/artist-profile-view";

export const dynamic = "force-dynamic";

export default async function ArtistProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ name: string }>;
  searchParams: Promise<{ browseId?: string }>;
}) {
  const [{ name: rawName }, { browseId }] = await Promise.all([params, searchParams]);
  const decodedName = decodeURIComponent(rawName).trim();

  const qs = new URLSearchParams({ name: decodedName });
  if (browseId?.trim()) qs.set("browseId", browseId.trim());

  const res = await fetchGoApi<ArtistProfileData>(`/api/youtube/artist?${qs.toString()}`);

  const profile: ArtistProfileData = res.data ?? {
    name: decodedName || "Artis",
    description: "",
    subscribers: "",
    avatarUrl: "",
    bannerUrl: "",
    songs: [],
    releases: [],
  };

  return <ArtistProfileView profile={profile} />;
}
