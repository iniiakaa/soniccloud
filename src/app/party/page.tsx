import { getSessionUser } from "@/lib/go-api";
import { PartyRoom } from "@/components/party-room";

export const dynamic = "force-dynamic";

export default async function PartyPage() {
  const user = await getSessionUser();
  return <PartyRoom isAuthenticated={Boolean(user)} />;
}
