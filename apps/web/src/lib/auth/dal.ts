import { redirect } from "next/navigation";
import { getServerSession } from "./session";

export async function requireWebSession() {
  const session = await getServerSession();
  if (!session) redirect("/sign-in");
  return session;
}
