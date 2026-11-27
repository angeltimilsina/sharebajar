import type { Metadata } from "next";
import { ProposalPage } from "@/components/creator/ProposalPage";

export const metadata: Metadata = { title: "Governance proposal — BAJAR" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProposalPage id={id} />;
}
