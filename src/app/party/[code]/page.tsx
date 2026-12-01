import { getSessionUser } from "@/lib/go-api";
import { PartyRoom } from "@/components/party-room";

export const dynamic = "force-dynamic";

export default async function PartyJoinPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const [{ code }, user] = await Promise.all([params, getSessionUser()]);
  return <PartyRoom initialCode={code} isAuthenticated={Boolean(user)} />;
}
