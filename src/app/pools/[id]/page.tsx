import type { Metadata } from "next";
import { PoolPage } from "@/components/creator/PoolPage";

export const metadata: Metadata = { title: "Community pool — BAJAR" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PoolPage id={id} />;
}
